/**
 * Workspace 0 — Live AI & Look-Dev Monitor: 2-pane workbench (Viewport >= 65% + 264px Inspector/Outliner)
 * with Glass-Box progressive pass-peel, Blender 5.3 bridge pill, "AI Working" takeover, Canvas Lock, and MCP Recipe Card.
 */
import {
  COMPUTE_MODES,
  DETAIL_DEFAULT,
  GRIT_DEFAULT,
  STYLE_CARTRIDGES,
  clamp,
  clampDetail,
  clampPercent,
  sha256Hex,
  type CompanionEnvironmentMode,
  type ComputeMode,
  type EffectiveComputeMode,
  type SketchDocument,
} from '@sakugra/contracts';
import { applyStyleCartridgeToGbuffer, compileRedlineHints, gradePlateForDetail, liftSketchToGbuffer } from '@sakugra/pixel-renderer';
import { MONITOR_SCENES, type MonitorSceneInfo } from '../monitorSceneList.ts';
import { lightDirFromAzimuth, renderGbufferExplodedPass, type MonitorGbufferPayload } from '../monitorScenes.ts';
import { COMPUTE_MODE_EVENT, COMPUTE_MODE_KEY, parseStoredComputeMode } from './companionChrome.ts';
import { showStudioToast } from './contextMenu.ts';
import { h } from './dom.ts';
import {
  compositeWildcardSplitRgba,
  createMonitorGpuContext,
  resolveWildcardPair,
  steerLiveMonitorPrompt,
  type LiveSteerDecision,
} from './liveLookDirector.ts';
import {
  GLASSBOX_PASSES,
  GLASSBOX_PASS_LABELS,
  MonitorOutliner,
  MonitorWorkerPool,
  applyEnvironmentRgba,
  applyPassPeelRgba,
  bindMonitorStageMenu,
  buildCartridgePicker,
  buildGlassBoxChrome,
  buildMonitorStaticCards,
  buildRecipeJson,
  buildTransportBar,
  decodePngBytes,
  drawAssetMetaOnCanvas,
  formatCollabPrompt,
  monitorPoolSize,
  sha256HexBytes,
  type BinAsset,
  type BlenderBridgeStatus,
  type GlassBoxChrome,
  type GlassBoxPassId,
  type McpStepEvent,
  type PoolWorker,
} from './sceneMonitorOutliner.ts';

export { MonitorWorkerPool, monitorPoolSize, type PoolWorker };

interface FrameMsg {
  id: number;
  key: string;
  frame: number;
  w: number;
  h: number;
  rgba?: Uint8Array;
  sha256?: string;
  frames?: number;
  kernel?: string;
  ms?: number;
  gbuffer?: MonitorGbufferPayload;
  error?: string;
}

interface StoredGbuffer extends MonitorGbufferPayload {
  readonly w: number;
  readonly h: number;
}

/** Monitor post-look on RGBA: contrast (%) around mid-grey, warmth shifts red up / blue down; alpha kept, clamped per channel. */
export function gradeRgba(src: Uint8ClampedArray, contrastPct: number, warmth: number) {
  const out = new Uint8ClampedArray(src.length);
  const k = 1 + contrastPct / 100;
  for (let i = 0; i < src.length; i += 4) {
    out[i] = (src[i] - 128) * k + 128 + warmth;
    out[i + 1] = (src[i + 1] - 128) * k + 128;
    out[i + 2] = (src[i + 2] - 128) * k + 128 - warmth;
    out[i + 3] = src[i + 3];
  }
  return out;
}

/** Grit dial around 50: above adds fixed-seed paper grain and ink bite, below smooths. Same pixels in, same pixels out. */
export function applyGritRgba(src: Uint8ClampedArray, w: number, grit: number) {
  const d = (clampPercent(grit, GRIT_DEFAULT) - 50) / 50;
  const out = new Uint8ClampedArray(src);
  if (!d) return out;
  for (let i = 0, p = 0; i < src.length; i += 4, p++) {
    if (d > 0) {
      let n = Math.imul(p ^ 0x5bd1e995, 0x27d4eb2d);
      n = Math.imul(n ^ (n >>> 15), 0x2c1b3c6d);
      const grain = (((n >>> 24) & 255) / 255 - 0.5) * 56 * d;
      const bite = src[i] * 0.299 + src[i + 1] * 0.587 + src[i + 2] * 0.114 < 112 ? 28 * d : 0;
      for (let c = 0; c < 3; c++) out[i + c] = src[i + c] + grain - bite;
    } else {
      const l = p % w ? i - 4 : i;
      const r = p % w < w - 1 ? i + 4 : i;
      for (let c = 0; c < 3; c++) out[i + c] = src[i + c] * (1 + d * 0.6) - d * 0.3 * (src[l + c] + src[r + c]);
    }
  }
  return out;
}

export interface MonitorFeedEvent { kind: 'stage_apply' | 'studio_command' | 'mcp_render' | 'sheet' | 'export' | 'info'; text: string; at: string; go?: string; sha?: string; cartridge?: string; }

/** A frame an MCP tool just drew, mirrored live by `POST /api/mcp-mirror`. */
export interface McpRenderEvent { tool: string; cartridgeId?: string; title?: string; width: number; height: number; pngBase64?: string; sha256: string; ai_generated_pixels: 0; timestamp?: string; }

type Zoom = 'fit' | 1 | 2 | 4;
const rng = (min: number, max: number, step: number, value: number, attr: string) => h('input', { type: 'range', min: String(min), max: String(max), step: String(step), value: String(value), [attr]: '' });
const pill = () => h('span', { class: 'pill mono' });

export class SceneMonitorWorkspace {
  readonly id = 'monitor';
  readonly title = 'Live AI & Look-Dev';
  readonly el: HTMLElement;
  scene: MonitorSceneInfo = MONITOR_SCENES[0];
  sceneId = '';
  cartridge = MONITOR_SCENES[0].cartridge;
  frame = 0;
  frames = MONITOR_SCENES[0].frames;
  fps = MONITOR_SCENES[0].fps;
  playing = false;
  loop = true;
  zoom: Zoom = 'fit';
  lightAz = -40;
  yawDeg = 0;
  rendered = 0;
  lastSha = '';
  lastError = '';
  readonly feed: MonitorFeedEvent[] = [];
  mirror: McpRenderEvent | null = null;
  readonly outliner: MonitorOutliner;
  activePass: GlassBoxPassId = 'cartridge_print';
  /** 1-click Companion environment feel (`dry_rag` = untouched baseline). */
  environmentMode: CompanionEnvironmentMode = 'dry_rag';
  /** Compute mode (`gpu_fast` WebGL2 Pass-2 vs `cpu_exact` deterministic worker). */
  computeMode: ComputeMode = 'gpu_fast';
  effectiveComputeMode: EffectiveComputeMode = 'cpu_exact';
  /** Live Wildcard A/B counter-pitch split comparison state. */
  wildcardActive = false;
  wildcardCartridge = 'risograph_2ink';
  wildcardSplit = 0.5;
  lastSteerPrompt = '';
  /** 5-stop Detail dial (0..100): every frame on screen goes through gradePlateForDetail (55 = untouched). */
  detail = DETAIL_DEFAULT;
  /** Companion Grit dial (0..100, 50 = untouched), applied to every frame on screen. */
  grit = GRIT_DEFAULT;
  /** Last drawing applied from the pad. */
  sketchDoc: SketchDocument | null = null;
  /** Plug point for the sketch consumer (2D-to-3D lift / redline pass). */
  onSketch: (doc: SketchDocument) => void = () => {};
  onLightChange: () => void = () => {};
  aiWorking = false;
  lastStep: McpStepEvent | null = null;
  canvasLocked = false;
  queuedCount = 0;
  blenderStatus = { connected: false, blenderVersion: '5.3', lastAssetName: null as string | null, pushCount: 0 };
  copied = '';
  /** Called after every cartridge pick so the Forge X-Ray / Exploded Pass deck follows the look on screen. */
  onCartridge: (id: string) => void = () => {};
  /** Called whenever the Glass-Box pass peel changes (buttons, MCP steps, the Companion scrub). */
  onPassChange: (pass: GlassBoxPassId) => void = () => {};
  /** User pass / cartridge picks only (not AI peels or remote director state), so the companion can publish them. */
  onUserPick: (what: 'pass' | 'cartridge') => void = () => {};
  /** Called whenever the Companion environment mode changes (`dry_rag` | `wet_night` | `raking_torch`). */
  onEnvironmentChange: (mode: CompanionEnvironmentMode) => void = () => {};
  /** Called whenever Wildcard A/B split mode toggles. */
  onWildcardChange: (on: boolean) => void = () => {};
  /** Called whenever Detail changes from inside Monitor / live prompt steering. */
  onDetailChange: (detail: number) => void = () => {};
  /** Called after in-app `directFromPrompt` executes so Companion updates ticker & syncs `/api/director-state`. */
  onLiveDirect: (decision: LiveSteerDecision) => void = () => {};

  readonly nav: (id: string) => void;
  /** A Bin video on screen: Play / seek drive it instead of the scene kernel. */
  private video: HTMLVideoElement | null = null;
  private readonly pool: MonitorWorkerPool<FrameMsg>;
  private readonly gpuCtx = createMonitorGpuContext();
  private readonly gbufStore = new Map<string, Map<number, StoredGbuffer>>();
  private readonly wildcardCache = new Map<string, ImageData>();
  private peelTimers: number[] = [];
  private draggingSplit = false;
  private torchUV: [number, number] | null = null;
  private syncingCompute = false;
  private key = '';
  private reqId = 0;
  private readonly cache = new Map<number, { img: ImageData; sha: string; ms: number }>();
  private readonly inflight = new Set<number>();
  private kernelName = MONITOR_SCENES[0].kernel;
  private visible = false;
  private started = false;
  private raf = 0;
  private acc = 0;
  private lastT = 0;
  private mirrorImg: ImageData | null = null;
  private readonly gb: GlassBoxChrome;
  private readonly touchedMap = new Map<string, { row: HTMLElement; focusEl: HTMLElement }>();

  private readonly canvas = h('canvas', { class: 'px mon-canvas', 'data-monitor-canvas': '', width: MONITOR_SCENES[0].w, height: MONITOR_SCENES[0].h });
  private readonly stageBox = h('div', { class: 'mon-stage' });
  private readonly hudTitle = h('span', { class: 'mon-hud-title' });
  private readonly hudLive = h('span', { class: 'mon-hud-live', text: 'PAUSED' });
  private readonly playBtn = h('button', { class: 'tp-play', 'data-monitor-play': '', title: 'Play / Pause (Space)', text: '▶ Play' });
  private readonly loopBtn = h('button', { class: 'on', 'data-monitor-loop': '', title: 'Loop playback', text: '⟲ Loop' });
  private readonly fpsPick = h('select', { 'data-monitor-fps': '', title: 'Playback rate' });
  private readonly slider = h('input', { type: 'range', min: '0', max: '47', step: '1', value: '0', class: 'tp-slider', 'data-monitor-frame': '' });
  private readonly frameLabel = h('span', { class: 'tp-time', 'data-monitor-frame-label': '', text: 'Frame 00 / 48' });
  private readonly bufferLabel = h('span', { class: 'muted', 'data-monitor-buffer': '' });
  private readonly zoomBtns = new Map<Zoom, HTMLButtonElement>();
  private readonly cartTitle = h('div', { class: 'mon-cart-title', 'data-monitor-cartridge': '' });
  private readonly chips = new Map<string, HTMLButtonElement>();
  private readonly lightIn = rng(-180, 180, 5, -40, 'data-monitor-light');
  private readonly lightVal = pill();
  private readonly yawIn = rng(-180, 180, 5, 0, 'data-monitor-yaw');
  private readonly yawVal = pill();
  private readonly contrastIn = rng(-40, 40, 1, 0, 'data-monitor-contrast');
  private readonly contrastVal = pill();
  private readonly warmthIn = rng(-40, 40, 1, 0, 'data-monitor-warmth');
  private readonly warmthVal = pill();
  private readonly collabNote = h('input', { type: 'text', maxlength: '200', placeholder: 'e.g. Add crimson lanterns & dramatic low camera...', 'data-collab-note': '' });
  private readonly shaOut = h('code', { class: 'mon-sha', 'data-monitor-sha': '', text: 'not rendered yet' });
  private readonly receiptInfo = h('div', { class: 'note' });
  private readonly status = h('div', { class: 'note', 'data-monitor-status': '' });
  private readonly mcpBadge = h('span', { class: 'mon-mcp-badge', 'data-monitor-mcp-badge': '', hidden: true });

  constructor(makeWorker: () => Worker, nav: (id: string) => void, poolSize = monitorPoolSize()) {
    this.nav = nav;
    this.pool = new MonitorWorkerPool<FrameMsg>(
      () => {
        try { return makeWorker() as unknown as PoolWorker; }
        catch (e) { throw new Error(`render worker unavailable: ${(e as Error).message}`); }
      },
      (m) => this.onFrame(m),
      (msg) => this.fail(msg),
      poolSize,
    );
    this.outliner = new MonitorOutliner(this);
    try {
      if (typeof localStorage !== 'undefined') this.computeMode = parseStoredComputeMode(localStorage.getItem(COMPUTE_MODE_KEY));
    } catch {
      // storage blocked
    }
    this.effectiveComputeMode = this.gpuCtx.resolveMode(this.computeMode);
    this.gb = buildGlassBoxChrome(
      (p) => this.pickPassPeel(p),
      () => this.takeOverControls(),
      () => this.copy(this.callableMcpRecipe()),
      {
        onEnv: (m) => this.setEnvironmentMode(m),
        onToggleCompute: () => this.setComputeMode(this.computeMode === 'cpu_exact' ? 'gpu_fast' : 'cpu_exact', true, true),
        onToggleWildcard: () => this.setWildcardMode(!this.wildcardActive),
        onPickWildcardTake: (take) => {
          if (take === 'B') this.setCartridge(this.wildcardCartridge);
          this.setWildcardMode(false);
        },
      },
    );

    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener(COMPUTE_MODE_EVENT, (ev: Event) => {
        const d = (ev as CustomEvent<{ mode?: ComputeMode; source?: string }>).detail;
        if (!d || d.source === 'monitor' || !d.mode) return;
        this.syncingCompute = true;
        try {
          this.setComputeMode(d.mode, false, false);
        } finally {
          this.syncingCompute = false;
        }
      });
    }

    this.playBtn.addEventListener('click', () => this.toggle());
    this.loopBtn.addEventListener('click', () => ((this.loop = !this.loop), this.loopBtn.classList.toggle('on', this.loop)));
    for (const f of [12, 24, 30, 60]) this.fpsPick.append(h('option', { value: String(f), text: `${f} fps` }));
    this.fpsPick.value = String(this.fps);
    this.fpsPick.addEventListener('change', () => ((this.fps = Number(this.fpsPick.value)), this.saveLook()));
    this.slider.addEventListener('input', () => this.seek(Number(this.slider.value)));
    this.stageBox.append(this.canvas, h('div', { class: 'mon-hud' }, this.hudTitle, this.hudLive), this.mcpBadge, this.gb.wildcardHud);
    this.bindCanvasInteractions();
    new ResizeObserver(() => this.applyZoom()).observe(this.stageBox);
    const transport = buildTransportBar(this.playBtn, this.loopBtn, this.fpsPick, this.slider, this.frameLabel, this.zoomBtns, (d) => this.seek(this.frame + d), (end) => this.seek(end ? this.frames - 1 : 0), (z) => this.setZoom(z));
    const viewport = h('section', { class: 'mon-pane mon-view' }, this.gb.topbar, this.gb.aiBanner, this.gb.lockedBanner, this.stageBox, transport, h('div', { class: 'row tp-foot' }, this.bufferLabel, this.status));

    const picker = buildCartridgePicker(this.chips, (id) => this.pickCartridge(id));
    const row = (label: string, input: HTMLInputElement, val: HTMLElement, keys: string[]): HTMLElement => {
      const r = h('label', { class: 'mon-slider' }, h('span', { text: label }), input, val);
      for (const k of keys) this.touchedMap.set(k, { row: r, focusEl: input });
      return r;
    };
    const lightRow = row('Key light', this.lightIn, this.lightVal, ['lightAz', 'light']);
    const yawRow = row('Yaw', this.yawIn, this.yawVal, ['yawDeg', 'yaw']);
    const contrastRow = row('Contrast', this.contrastIn, this.contrastVal, ['contrast']);
    const warmthRow = row('Warmth', this.warmthIn, this.warmthVal, ['warmth']);
    const cartCard = h('div', { class: 'card', 'data-cartridge-card': '' }, h('div', { class: 'card-head', text: '33-Style Cartridge' }), this.cartTitle, picker);
    this.touchedMap.set('cartridge', { row: cartCard, focusEl: this.chips.get('native') ?? cartCard });

    this.lightIn.addEventListener('input', () => ((this.lightAz = +this.lightIn.value), this.paintReadouts(), this.onLightOrCartridgeChanged(), this.saveLook()));
    this.yawIn.addEventListener('input', () => ((this.yawDeg = +this.yawIn.value), this.paintReadouts(), this.invalidate(), this.saveLook()));
    for (const g of [this.contrastIn, this.warmthIn]) g.addEventListener('input', () => (this.paintReadouts(), this.draw(), this.saveLook()));
    this.collabNote.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        this.directFromPrompt(this.collabNote.value, { source: 'inspector' });
      }
    });
    const inspector = h(
      'aside',
      { class: 'mon-pane mon-inspector' },
      cartCard,
      h('div', { class: 'card' }, h('div', { class: 'card-head' }, h('span', { text: 'Light, Camera & Grade' }), h('button', { 'data-monitor-reset': '', title: 'Reset light, yaw, contrast and warmth', text: 'Reset', onclick: () => this.resetLook() })), lightRow, yawRow, contrastRow, warmthRow),
      this.gb.recipeCard,
      ...buildMonitorStaticCards(this.collabNote, this.shaOut, this.receiptInfo, () => this.copy(this.collabPrompt()), (id) => this.nav(id), () => this.download(), () => this.directFromPrompt(this.collabNote.value, { source: 'inspector' })),
      this.outliner.el,
    );

    this.el = h('div', { class: 'workspace ws-monitor', 'data-workspace': this.id }, viewport, inspector);
    bindMonitorStageMenu(this.stageBox, () => this.copy(this.collabPrompt()), (id) => this.nav(id), () => this.download(), () => Boolean(this.lastSha), () => this.copy(this.receiptText()), () => this.resetLook());
    document.addEventListener('keydown', (e) => this.key_(e));
    this.syncTopbarControls();
    this.loadScene(this.outliner.store.scenes[0]?.id ?? this.scene.id, false);
  }

  undoSceneEdit(): boolean { return this.outliner.undo(); }
  redoSceneEdit(): boolean { return this.outliner.redo(); }
  renameScene(id: string, label?: string): boolean {
    if (label !== undefined) return this.outliner.store.renameScene(id, label);
    this.outliner.rename(id);
    return true;
  }

  look(): { starterId: string; cartridge: string; lightAz: number; yawDeg: number; contrast: number; warmth: number; fps: number } {
    const [contrast, warmth] = this.grade();
    return { starterId: this.scene.id, cartridge: this.cartridge, lightAz: this.lightAz, yawDeg: this.yawDeg, contrast, warmth, fps: this.fps };
  }
  private saveLook(): void { if (this.sceneId) this.outliner.store.patchScene(this.sceneId, this.look()); }

  show(): void {
    this.visible = true;
    this.applyZoom();
    if (!this.started) { this.started = true; this.invalidate(); this.play(true); } else this.pump();
  }
  hide(): void { this.visible = false; this.play(false); }

  log(kind: MonitorFeedEvent['kind'], text: string, go?: string, extra: Pick<MonitorFeedEvent, 'sha' | 'cartridge'> = {}): void {
    this.feed.unshift({ kind, text, at: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }), go, ...extra });
    this.feed.length = Math.min(this.feed.length, 40);
    this.outliner.renderFeed();
  }

  state() {
    return {
      scene: this.scene.id,
      cartridge: this.cartridge,
      frame: this.frame,
      frames: this.frames,
      playing: this.playing,
      cached: this.cache.size,
      sha: this.lastSha,
      error: this.lastError,
      workers: this.pool.size,
      workersStarted: this.pool.started,
      mirror: this.mirror ? this.mirror.tool : null,
      computeMode: this.computeMode,
      effectiveComputeMode: this.effectiveComputeMode,
      wildcardActive: this.wildcardActive,
      wildcardCartridge: this.wildcardCartridge,
    };
  }
  dispose(): void {
    this.cancelProgressivePeel();
    this.play(false);
    this.pool.dispose();
    this.gpuCtx.engine?.dispose();
  }

  // ------------------------------------------------------------------ Glass-Box AI, Blender & Bin

  onMcpStep(step: McpStepEvent, locked = this.canvasLocked): void {
    this.lastStep = step;
    this.refreshRecipeCard();
    if (locked) { this.setCanvasLocked(true, ++this.queuedCount); return; }
    this.aiWorking = true;
    this.gb.aiStep.textContent = `${step.stepIndex}/4`;
    this.gb.aiLabel.textContent = `AI Working · ${step.tool} · ${step.label || step.pass}`;
    this.gb.aiBanner.hidden = false;
    this.setPassPeel(step.pass);
    this.markTouched(step.touchedControls ?? []);
    if (step.pngBase64) void this.paintBase64Frame(step.pngBase64, step.sha256 ?? '', `MCP STEP ${step.stepIndex}/4 · ${step.tool}`);
  }

  setPassPeel(pass: GlassBoxPassId): void {
    this.syncPassButtons(pass);
    if (this.mirror && this.mirrorImg) this.paintMirrorImg();
    else if (!this.mirror) this.draw();
    else this.paintVideo();
  }

  /** A user's pass pick wins over an AI peel still animating: its pending timers would re-peel to the AI's target pass. */
  pickPassPeel(pass: GlassBoxPassId): void {
    if (this.peelTimers.length) {
      this.cancelProgressivePeel();
      this.aiWorking = false;
      this.gb.aiBanner.hidden = true;
    }
    this.setPassPeel(pass);
    this.onUserPick('pass');
  }

  pickCartridge(id: string): void {
    this.setCartridge(id);
    this.onUserPick('cartridge');
  }

  setDetail(detail: number): void {
    this.detail = clampDetail(detail);
    this.onDetailChange(this.detail);
    this.setPassPeel(this.activePass);
  }

  setGrit(grit: number): void {
    this.grit = clampPercent(grit, GRIT_DEFAULT);
    this.setPassPeel(this.activePass);
  }

  applySketchDocument(doc: SketchDocument): void {
    this.sketchDoc = doc;
    const redlines = compileRedlineHints(doc);
    if (redlines.count > 0) {
      this.log('info', `Redline targets (${redlines.count}): ${redlines.summary}`);
    }
    const hasForm = doc.strokes.some((s) => s.layer === 'silhouette' || s.layer === 'crease');
    if (hasForm) {
      const lifted = liftSketchToGbuffer(doc);
      const sunlit = new Uint8Array(lifted.shadowMask.length);
      for (let i = 0; i < sunlit.length; i++) sunlit[i] = 255 - lifted.shadowMask[i];
      const gbuf: StoredGbuffer = {
        w: lifted.width,
        h: lifted.height,
        diffuseRgba: lifted.diffuseRgba,
        normalRgba: lifted.normalRgba,
        partIds: Int32Array.from(lifted.partIds),
        shadowMask: sunlit,
        texelScale: 1,
      };
      const gk = this.geomKey();
      let perFrame = this.gbufStore.get(gk);
      if (!perFrame) {
        perFrame = new Map();
        this.gbufStore.set(gk, perFrame);
      }
      perFrame.set(this.frame, gbuf);
      const spec = STYLE_CARTRIDGES.find((c) => c.id === this.cartridge) ?? STYLE_CARTRIDGES[0];
      const shaded = applyStyleCartridgeToGbuffer(
        spec.id,
        { width: gbuf.w, height: gbuf.h, diffuseRgba: gbuf.diffuseRgba, normalRgba: gbuf.normalRgba, partIds: gbuf.partIds, shadowMask: gbuf.shadowMask },
        { ground: true, grid: false, detail: this.detail, lightDir: lightDirFromAzimuth(this.lightAz) },
      );
      const img = new ImageData(new Uint8ClampedArray(shaded.rgba), gbuf.w, gbuf.h);
      this.mirror = null;
      this.mirrorImg = null;
      this.cache.set(this.frame, { img, sha: lifted.sha256, ms: 0 });
      this.draw();
      this.log('info', `Lifted sketch to 3D G-buffer (${lifted.width}x${lifted.height}) · ${spec.shortCode}`);
    } else {
      this.log('info', `Sketch applied · ${doc.strokes.length} strokes`);
    }
    this.onSketch(doc);
  }

  setEnvironmentMode(mode: CompanionEnvironmentMode): void {
    this.environmentMode = mode;
    this.syncTopbarControls();
    this.onEnvironmentChange(mode);
    if (this.usesGpuFast() && !this.mirror) this.repopulateGpuCacheFromGbuffers();
    this.setPassPeel(this.activePass);
  }

  setComputeMode(mode: ComputeMode, persist = false, broadcast = false): void {
    if (!(COMPUTE_MODES as readonly string[]).includes(mode)) return;
    const prevEff = this.effectiveComputeMode;
    this.computeMode = mode;
    this.effectiveComputeMode = this.gpuCtx.resolveMode(mode);
    this.syncTopbarControls();
    if (persist) {
      try {
        if (typeof localStorage !== 'undefined') localStorage.setItem(COMPUTE_MODE_KEY, mode);
      } catch {
        // storage blocked
      }
    }
    if (broadcast && !this.syncingCompute && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(COMPUTE_MODE_EVENT, { detail: { mode, source: 'monitor' } }));
    }
    if (prevEff !== this.effectiveComputeMode && !this.mirror) {
      if (this.usesGpuFast()) this.repopulateGpuCacheFromGbuffers();
      else this.invalidate();
    } else if (!this.mirror) {
      this.draw();
    }
  }

  setWildcardMode(on: boolean, wildcardCartridgeId?: string): void {
    this.wildcardActive = Boolean(on);
    const wc = resolveWildcardPair(this.lastSteerPrompt || this.scene.label, this.cartridge);
    this.wildcardCartridge = wildcardCartridgeId && STYLE_CARTRIDGES.some((c) => c.id === wildcardCartridgeId) ? wildcardCartridgeId : wc.takeBId;
    this.wildcardCache.clear();
    this.syncTopbarControls();
    this.onWildcardChange(this.wildcardActive);
    if (!this.mirror) this.draw();
  }

  /** Execute a natural-language direction live against the animated 3D scene (with visible 4-step Glass-Box peel). */
  directFromPrompt(rawPrompt: string, opts: { source?: 'companion' | 'inspector' | 'mcp'; skipPeel?: boolean } = {}): LiveSteerDecision {
    const [curContrast, curWarmth] = this.grade();
    const decision = steerLiveMonitorPrompt({
      prompt: rawPrompt,
      currentSceneId: this.scene.id,
      currentCartridge: this.cartridge,
      currentLightAz: this.lightAz,
      currentYawDeg: this.yawDeg,
      currentContrast: curContrast,
      currentWarmth: curWarmth,
      currentDetail: this.detail,
      currentEnvironmentMode: this.environmentMode,
      wildcardCounterPitch: this.wildcardActive,
    });
    this.lastSteerPrompt = decision.prompt;
    if (this.canvasLocked) {
      this.setCanvasLocked(true, ++this.queuedCount);
      this.log('studio_command', `queued while locked: ${decision.summary}`, 'monitor', { cartridge: decision.cartridgeId });
      return decision;
    }

    this.clearMirror();
    if (decision.sceneChanged) {
      this.loadScene(decision.sceneId, this.visible);
    }
    this.cartridge = decision.cartridgeId;
    this.lightIn.value = String((this.lightAz = decision.lightAz));
    if (this.scene.yaw && decision.yawDeg !== this.yawDeg) {
      this.yawIn.value = String((this.yawDeg = decision.yawDeg));
    }
    this.contrastIn.value = String(decision.contrast);
    this.warmthIn.value = String(decision.warmth);
    this.detail = decision.detail;
    this.onDetailChange(this.detail);
    this.environmentMode = decision.environmentMode;
    this.onEnvironmentChange(this.environmentMode);
    this.wildcardActive = decision.wildcardEnabled;
    this.wildcardCartridge = decision.wildcardCartridgeId;
    this.wildcardCache.clear();
    this.onWildcardChange(this.wildcardActive);
    this.onCartridge(this.cartridge);

    this.lastStep = {
      type: 'mcp_step',
      jobId: `live_${Date.now().toString(36)}`,
      tool: 'sakugra_direct',
      pass: 'cartridge_print',
      stepIndex: 4,
      label: decision.summary,
      cartridgeId: decision.cartridgeId,
      touchedControls: decision.touchedControls,
      recipeCall: decision.recipeCall,
      ai_generated_pixels: 0,
      timestamp: new Date().toISOString(),
    };
    this.syncTopbarControls();
    this.paintReadouts();
    this.onLightOrCartridgeChanged();
    this.saveLook();
    if (this.visible && !this.playing) this.play(true);

    if (!opts.skipPeel) {
      this.runProgressivePeel(decision.summary, decision.touchedControls);
    }
    this.log('studio_command', `Direct · ${decision.summary}`, 'monitor', { sha: this.lastSha, cartridge: decision.cartridgeId });
    if (opts.source !== 'mcp') this.onLiveDirect(decision);
    return decision;
  }

  /** Run a visible 4-stage Glass-Box pass peel (`Base Tone -> 3D Normals & Shadow -> Cloth & Keypose -> Cartridge Print`). */
  runProgressivePeel(label: string, touchedControls: string[] = ['cartridge'], targetPass: GlassBoxPassId = 'cartridge_print'): void {
    this.cancelProgressivePeel();
    this.aiWorking = true;
    this.gb.aiBanner.hidden = false;
    this.markTouched(touchedControls);
    const sequence: GlassBoxPassId[] = ['base_tone', 'normals_shadow', 'cloth_keypose', targetPass];
    const applyStage = (idx: number): void => {
      const pass = sequence[idx];
      this.gb.aiStep.textContent = `${idx + 1}/4`;
      this.gb.aiLabel.textContent = `AI Directing · ${GLASSBOX_PASS_LABELS[pass]} · ${label}`;
      this.setPassPeel(pass);
    };
    applyStage(0);
    if (typeof window === 'undefined' || typeof window.setTimeout !== 'function') {
      applyStage(3);
      return;
    }
    for (let i = 1; i < sequence.length; i++) {
      this.peelTimers.push(window.setTimeout(() => applyStage(i), i * 140));
    }
    this.peelTimers.push(
      window.setTimeout(() => {
        this.aiWorking = false;
        this.gb.aiBanner.hidden = true;
      }, sequence.length * 140 + 900),
    );
  }

  private cancelProgressivePeel(): void {
    if (typeof window !== 'undefined' && typeof window.clearTimeout === 'function') {
      for (const id of this.peelTimers) window.clearTimeout(id);
    }
    this.peelTimers = [];
  }

  private syncTopbarControls(): void {
    for (const [m, b] of this.gb.envBtns) {
      const on = m === this.environmentMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
    }
    const wantsGpu = this.computeMode !== 'cpu_exact';
    const isGpu = this.effectiveComputeMode === 'gpu_fast';
    this.gb.computeBtn.textContent = isGpu ? 'GPU Fast' : wantsGpu ? 'CPU Bit-Exact (Fallback)' : 'CPU Bit-Exact';
    this.gb.computeBtn.classList.toggle('on', isGpu);
    this.gb.computeBtn.setAttribute('aria-pressed', String(isGpu));

    this.gb.wildcardBtn.classList.toggle('on', this.wildcardActive);
    this.gb.wildcardBtn.setAttribute('aria-pressed', String(this.wildcardActive));
    this.gb.wildcardHud.hidden = !this.wildcardActive || Boolean(this.mirror);
    if (this.wildcardActive) {
      const wc = resolveWildcardPair(this.lastSteerPrompt || this.scene.label, this.cartridge);
      const specB = STYLE_CARTRIDGES.find((c) => c.id === this.wildcardCartridge);
      this.gb.wildcardTakeABtn.textContent = `Lock A · ${wc.takeACode}`;
      this.gb.wildcardTakeBBtn.textContent = `Use B · ${specB?.shortCode ?? wc.takeBCode}`;
    }
  }

  private bindCanvasInteractions(): void {
    const updateSplitOrTorch = (ev: PointerEvent, down = false): void => {
      const rect = this.canvas.getBoundingClientRect();
      if (!(rect.width > 0 && rect.height > 0)) return;
      const ux = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
      const uy = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
      if (this.wildcardActive && !this.mirror) {
        if (down) this.draggingSplit = true;
        if (this.draggingSplit) {
          this.wildcardSplit = clamp(ux, 0.08, 0.92);
          this.draw();
        }
        return;
      }
      if (this.usesGpuFast() && !this.mirror) {
        this.torchUV = [ux, uy];
        if (!this.playing) this.draw();
      }
    };
    this.canvas.addEventListener('pointerdown', (e) => updateSplitOrTorch(e as PointerEvent, true));
    this.canvas.addEventListener('pointermove', (e) => updateSplitOrTorch(e as PointerEvent, false));
    this.canvas.addEventListener('pointerup', () => {
      this.draggingSplit = false;
    });
    this.canvas.addEventListener('pointerleave', () => {
      this.draggingSplit = false;
      if (this.torchUV) {
        this.torchUV = null;
        if (this.usesGpuFast() && !this.playing && !this.mirror) this.draw();
      }
    });
  }

  setBlenderStatus(status: BlenderBridgeStatus): void {
    const v = status.blenderVersion || '5.3';
    this.blenderStatus = { connected: status.connected, blenderVersion: v, lastAssetName: status.lastAssetName ?? null, pushCount: status.pushCount ?? this.blenderStatus.pushCount };
    const live = status.connected || Boolean(status.lastAssetName);
    this.gb.blenderPill.classList.toggle('live', live);
    this.gb.blenderPill.textContent = live ? `Blender ${v} · Live${this.blenderStatus.lastAssetName ? ` · ${this.blenderStatus.lastAssetName}` : ''}` : `Blender ${v} · Standby`;
  }

  setCanvasLocked(locked: boolean, queuedCount = this.queuedCount): void {
    this.canvasLocked = locked;
    this.queuedCount = locked ? queuedCount : 0;
    this.gb.lockedBanner.hidden = !locked;
    if (locked) this.gb.lockedBanner.textContent = `Canvas Locked — incoming AI & Blender pushes queue in Asset Bin (${this.queuedCount} queued)`;
  }

  callableMcpRecipe(): string {
    const cart = STYLE_CARTRIDGES.find((x) => x.id === this.cartridge);
    return buildRecipeJson(this.lastStep, { cartridgeId: cart ? cart.id : this.scene.cartridge, subject: 'showcase', scene: this.scene.id, lightAz: this.lightAz, yawDeg: this.yawDeg });
  }

  async showBinAsset(asset: BinAsset): Promise<void> {
    this.play(false);
    this.clearAiWork();
    this.clearMirror();
    const sha = asset.sha256 ?? '';
    const m: McpRenderEvent = { tool: `bin:${asset.source}`, title: asset.name, width: asset.width ?? 480, height: asset.height ?? 270, sha256: sha, ai_generated_pixels: 0, timestamp: asset.createdAt };
    this.mirror = m;
    if (asset.kind === 'video' && asset.dataUrl) {
      // a video is not a PNG: decode it with <video> so Play animates this subject, not the scene kernel
      const v = h('video', { src: asset.dataUrl, muted: true, loop: true, playsInline: true, preload: 'auto' });
      await new Promise<void>((ok, bad) => ((v.onloadeddata = () => ok()), (v.onerror = () => bad(new Error(`${asset.name}: video could not be decoded`)))));
      // a scene, cartridge or other asset was picked while this decoded: it owns the canvas now
      if (this.mirror !== m) return;
      v.onseeked = () => this.paintVideo();
      this.video = v;
      this.canvas.width = v.videoWidth || 480;
      this.canvas.height = v.videoHeight || 270;
      this.paintVideo();
      this.applyZoom();
    } else if (asset.pngBase64 || asset.dataUrl) {
      const bytes = asset.pngBase64 ? Uint8Array.from(atob(asset.pngBase64), (c) => c.charCodeAt(0)) : new Uint8Array(await (await fetch(asset.dataUrl!)).arrayBuffer());
      const bmp = await decodePngBytes(bytes);
      if (this.mirror !== m) return void bmp.close();
      this.mirrorImg = this.bmpToImageData(bmp);
      this.paintMirrorImg();
    } else {
      this.mirrorImg = null;
      drawAssetMetaOnCanvas(this.canvas, asset);
      this.applyZoom();
    }
    this.applyMirrorMeta(sha, `bin:${asset.source}`, `BIN · ${asset.name}`, `● ${asset.format.toUpperCase()}`, `0 AI Pixels · ${sha ? `SHA-256 ${sha.slice(0, 12)}… ✓` : asset.kind}`, false, `${this.canvas.width}x${this.canvas.height} · ${asset.name} (${asset.source}) · ai_generated_pixels 0`);
  }

  private takeOverControls(): void {
    let focusEl: HTMLElement = this.lightIn;
    for (const entry of this.touchedMap.values()) {
      if (entry.row.classList.contains('ai-touched')) { focusEl = entry.focusEl; break; }
    }
    this.clearAiWork();
    focusEl.focus();
  }

  private clearAiWork(): void {
    this.cancelProgressivePeel();
    this.aiWorking = false;
    this.gb.aiBanner.hidden = true;
    this.markTouched([]);
  }

  private markTouched(keys: string[]): void {
    for (const { row, focusEl } of this.touchedMap.values()) { row.classList.remove('ai-touched'); focusEl.classList.remove('ai-touched'); }
    for (const k of keys) {
      const e = this.touchedMap.get(k);
      if (e) { e.row.classList.add('ai-touched'); e.focusEl.classList.add('ai-touched'); }
    }
  }

  private syncPassButtons(pass: GlassBoxPassId): void {
    this.activePass = pass;
    for (const [id, b] of this.gb.passBtns) { b.classList.toggle('on', id === pass); b.setAttribute('aria-pressed', String(id === pass)); }
    this.onPassChange(pass);
  }
  private refreshRecipeCard(): void { this.gb.recipeCode.textContent = this.callableMcpRecipe(); }

  private bmpToImageData(bmp: ImageBitmap): ImageData {
    this.canvas.width = bmp.width;
    this.canvas.height = bmp.height;
    const ctx = this.canvas.getContext('2d')!;
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    return ctx.getImageData(0, 0, this.canvas.width, this.canvas.height);
  }

  private paintMirrorImg(): void {
    if (!this.mirrorImg) return;
    this.blitPeeled(this.mirrorImg.data, this.mirrorImg.width, this.mirrorImg.height);
    this.applyZoom();
  }

  private blitPeeled(rgba: Uint8ClampedArray, w: number, hh: number, skip2dPeel = false, skipEnv = false): void {
    if (this.canvas.width !== w || this.canvas.height !== hh) { this.canvas.width = w; this.canvas.height = hh; this.applyZoom(); }
    const g = gradePlateForDetail({ width: w, height: hh, rgba: new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.length) }, this.detail).rgba;
    const gClamped = new Uint8ClampedArray(g.buffer, g.byteOffset, g.length);
    const peeled = skip2dPeel ? gClamped : applyPassPeelRgba(gClamped, w, hh, this.activePass);
    const envOut = skipEnv ? peeled : applyEnvironmentRgba(peeled, w, hh, this.environmentMode);
    const gritted = this.grit === GRIT_DEFAULT ? envOut : applyGritRgba(envOut as Uint8ClampedArray, w, this.grit);
    this.canvas.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(gritted), w, hh), 0, 0);
  }

  private async paintBase64Frame(pngBase64: string, sha: string, hudText: string): Promise<void> {
    this.play(false);
    this.mirrorImg = this.bmpToImageData(await decodePngBytes(Uint8Array.from(atob(pngBase64), (c) => c.charCodeAt(0))));
    this.paintMirrorImg();
    if (sha) { this.lastSha = sha; this.shaOut.textContent = sha; this.canvas.dataset.sha256 = sha; }
    this.hudTitle.textContent = hudText;
  }

  private applyMirrorMeta(sha: string, tool: string, hudTitle: string, hudLive: string, badge: string, bad: boolean, info: string): void {
    this.lastSha = sha;
    this.shaOut.textContent = sha || tool;
    if (sha) this.canvas.dataset.sha256 = sha;
    this.canvas.dataset.mcpTool = tool;
    this.hudTitle.textContent = hudTitle;
    this.hudLive.textContent = hudLive;
    this.hudLive.classList.add('live');
    this.mcpBadge.hidden = false;
    this.mcpBadge.classList.toggle('bad', bad);
    this.mcpBadge.textContent = badge;
    this.receiptInfo.textContent = info;
    this.syncTopbarControls();
  }

  async showMcpRender(ev: McpRenderEvent): Promise<boolean> {
    const label = `${ev.tool}${ev.cartridgeId ? ` · ${ev.cartridgeId}` : ''}${ev.title ? ` · ${ev.title}` : ''}`;
    this.log('mcp_render', `${label} · ${ev.width}x${ev.height}`, 'monitor', { sha: ev.sha256, cartridge: ev.cartridgeId });
    if (!ev.pngBase64) return false;
    const bytes = Uint8Array.from(atob(ev.pngBase64), (c) => c.charCodeAt(0));
    const verified = (await sha256HexBytes(bytes)) === ev.sha256;
    this.play(false);
    this.clearAiWork();
    this.clearMirror();
    this.mirror = ev;
    this.mirrorImg = this.bmpToImageData(await decodePngBytes(bytes));
    this.paintMirrorImg();
    this.applyMirrorMeta(ev.sha256, ev.tool, `MCP LIVE · ${label}`, '● AI MIRROR', `${ev.ai_generated_pixels} AI Pixels · SHA-256 ${ev.sha256.slice(0, 12)}… ${verified ? '✓ verified' : '✗ mismatch'}`, !verified, `${this.mirrorImg.width}x${this.mirrorImg.height} · mirrored from ${ev.tool}${ev.timestamp ? ` at ${ev.timestamp}` : ''} · ai_generated_pixels ${ev.ai_generated_pixels}`);
    this.refreshRecipeCard();
    return verified;
  }

  private clearMirror(): void {
    if (!this.mirror) return;
    this.video?.pause();
    this.video = null;
    this.mirror = this.mirrorImg = null;
    this.frame = Math.min(this.frame, this.frames - 1);
    this.slider.max = String(Math.max(0, this.frames - 1));
    this.mcpBadge.hidden = true;
    delete this.canvas.dataset.mcpTool;
    this.canvas.width = this.scene.w;
    this.canvas.height = this.scene.h;
    this.paintReadouts();
    this.syncTopbarControls();
    this.applyZoom();
  }

  loadScene(id: string, autoplay: boolean): void {
    const item = this.outliner.store.find(id) ?? this.outliner.store.scenes.find((x) => x.starterId === id);
    const s = MONITOR_SCENES.find((x) => x.id === (item?.starterId ?? id));
    if (!s) return;
    this.clearMirror();
    this.scene = s; this.sceneId = item?.id ?? ''; this.cartridge = item?.cartridge ?? s.cartridge;
    this.frames = s.frames || 80; this.fps = item?.fps ?? s.fps; this.fpsPick.value = String(this.fps); this.frame = 0;
    this.lightIn.value = String((this.lightAz = item?.lightAz ?? this.lightAz));
    this.yawIn.value = String((this.yawDeg = s.yaw ? (item?.yawDeg ?? 0) : 0));
    if (item) [this.contrastIn.value, this.warmthIn.value] = [String(item.contrast), String(item.warmth)];
    this.yawIn.disabled = !s.yaw; this.yawIn.step = s.id === 'shinobi_katana' ? '45' : '5'; this.kernelName = s.kernel;
    this.canvas.width = s.w; this.canvas.height = s.h; this.outliner.mark(); this.paintReadouts(); this.applyZoom();
    if (this.started || autoplay) { this.started = true; this.invalidate(); if (autoplay) this.play(true); }
  }

  /** A cartridge pick always rebinds the scene on screen (also over a mirrored still), keeping the active pass peel. */
  setCartridge(id: string): void {
    const same = id === this.cartridge;
    if (same && !this.mirror) return;
    this.clearMirror();
    this.cartridge = id;
    this.wildcardCache.clear();
    if (this.wildcardActive) this.syncTopbarControls();
    this.paintReadouts();
    if (same) this.draw();
    else {
      this.onLightOrCartridgeChanged();
      this.saveLook();
    }
    this.onCartridge(id);
  }

  toggle(): void { this.play(!this.playing); }

  play(on: boolean): void {
    // a mirrored still stays on screen: Play never swaps it for the scene kernel's loop
    if (on && this.mirror && !this.video) {
      showStudioToast(`"${this.mirror.title ?? this.mirror.tool}" is a still frame: pick a Project Scene or cartridge to play a scene, or load a video from the Asset Bin.`);
      on = false;
    }
    if (this.video) void (on && this.visible ? this.video.play().catch((e: unknown) => this.fail(String((e as Error).message ?? e))) : this.video.pause());
    this.playing = on && this.visible;
    this.playBtn.textContent = this.playing ? '⏸ Pause' : '▶ Play';
    this.playBtn.classList.toggle('on', this.playing);
    this.hudLive.textContent = this.playing ? '● PLAYING' : 'PAUSED';
    this.hudLive.classList.toggle('live', this.playing);
    cancelAnimationFrame(this.raf);
    if (!this.playing) return;
    if (!this.loop && this.frame >= this.frames - 1) this.frame = 0;
    this.acc = 0;
    this.lastT = performance.now();
    const tick = (t: number): void => {
      if (!this.playing) return;
      if (this.video) return void (this.paintVideo(), (this.raf = requestAnimationFrame(tick)));
      this.acc +=Math.min(0.25, (t - this.lastT) / 1000);
      this.lastT = t;
      const stepS = 1 / this.fps;
      let moved = false;
      while (this.acc >= stepS) {
        let next = this.frame + 1;
        if (next >= this.frames) { if (!this.loop) { this.play(false); break; } next = 0; }
        if (!this.cache.has(next)) { this.acc = 0; break; }
        this.frame = next;
        this.acc -= stepS;
        moved = true;
      }
      if (moved) this.draw();
      this.pump();
      this.raf = requestAnimationFrame(tick);
    };
    this.raf = requestAnimationFrame(tick);
  }

  seek(f: number): void {
    const v = this.video;
    // shortcut: End / ►| still aim at the scene's last frame, so on a longer video they stop short; route them here when that matters
    if (v) return void (v.currentTime = Math.max(0, Math.min(this.videoFrames() - 1, Math.round(f))) / this.fps);
    const n = this.frames; this.clearMirror(); this.frame = ((Math.round(f) % n) + n) % n; this.draw(); this.pump();
  }

  private videoFrames(): number {
    const d = this.video?.duration ?? 0;
    return Number.isFinite(d) && d > 0 ? Math.max(1, Math.round(d * this.fps)) : 1;
  }

  /** Blit the Bin video's current frame through the active pass peel and move the transport with it. */
  private paintVideo(): void {
    const v = this.video;
    if (!v) return;
    const { width: w, height: hh } = this.canvas;
    const ctx = this.canvas.getContext('2d')!;
    ctx.drawImage(v, 0, 0, w, hh);
    if (this.activePass !== 'cartridge_print' || this.detail !== DETAIL_DEFAULT || this.grit !== GRIT_DEFAULT) this.blitPeeled(ctx.getImageData(0, 0, w, hh).data, w, hh);
    const n = this.videoFrames();
    this.frame = Math.min(n - 1, Math.floor(v.currentTime * this.fps));
    this.slider.max = String(n - 1); this.slider.value = String(this.frame);
    this.frameLabel.textContent = `Frame ${String(this.frame).padStart(Math.max(2, String(n).length), '0')} / ${n}`;
  }
  private setZoom(z: Zoom): void { this.zoom = z; this.applyZoom(); }

  private applyZoom(): void {
    for (const [z, b] of this.zoomBtns) b.classList.toggle('on', z === this.zoom);
    const { width: w, height: hh } = this.canvas;
    const cw = this.stageBox.clientWidth - 24, ch = this.stageBox.clientHeight - 24;
    const s = typeof this.zoom === 'number' ? this.zoom : cw > 0 && ch > 0 ? Math.max(0.25, Math.min(cw / w, ch / hh)) : 1;
    this.canvas.style.width = `${Math.round(w * s)}px`; this.canvas.style.height = `${Math.round(hh * s)}px`;
  }

  private geomKey(): string { return `${this.scene.id}|${this.yawDeg}`; }
  private configKey(): string { return `${this.scene.id}|${this.cartridge}|${this.lightAz}|${this.yawDeg}|${this.usesGpuFast() ? 'gpu' : 'cpu'}`; }

  private usesGpuFast(): boolean {
    return this.effectiveComputeMode === 'gpu_fast' && this.gpuCtx.engine !== null && this.cartridge !== 'native';
  }

  private shadeStoredGbufferGpu(gb: StoredGbuffer, cartridgeId: string, frameIndex: number): { rgba: Uint8Array; ms: number } {
    const eng = this.gpuCtx.engine!;
    const res = eng.shadeGbuffer(
      {
        width: gb.w,
        height: gb.h,
        diffuseRgba: gb.diffuseRgba,
        normalRgba: gb.normalRgba,
        partIds: gb.partIds,
        shadowMask: gb.shadowMask,
      },
      cartridgeId,
      {
        computeMode: 'gpu_fast',
        lightDir: lightDirFromAzimuth(this.lightAz),
        envMode: this.environmentMode,
        timeSec: frameIndex / Math.max(1, this.fps),
        torchUV: this.torchUV,
        texelScale: gb.texelScale,
      },
    );
    return { rgba: res.rgba, ms: res.stats.frameTimeMs };
  }

  /** Instant GPU re-shade over already-cached 3D G-Buffers (zero worker re-bake stall on Cartridge / Key-light changes). */
  private onLightOrCartridgeChanged(): void {
    this.wildcardCache.clear();
    if (this.usesGpuFast() && this.repopulateGpuCacheFromGbuffers()) return;
    this.invalidate();
  }

  private repopulateGpuCacheFromGbuffers(): boolean {
    if (!this.usesGpuFast()) return false;
    const gmap = this.gbufStore.get(this.geomKey());
    if (!gmap || gmap.size === 0) return false;
    this.key = this.configKey();
    this.inflight.clear();
    this.cache.clear();
    for (const [f, gb] of gmap) {
      const { rgba, ms } = this.shadeStoredGbufferGpu(gb, this.cartridge, f);
      const sha = f === this.frame ? sha256Hex(rgba) : '';
      this.cache.set(f, { img: new ImageData(new Uint8ClampedArray(rgba), gb.w, gb.h), sha, ms });
    }
    this.rendered = this.cache.size;
    this.draw();
    this.paintBuffer();
    if (this.cache.size < this.frames) this.pump();
    return true;
  }

  private invalidate(): void {
    this.key = this.configKey();
    this.cache.clear();
    this.wildcardCache.clear();
    this.inflight.clear();
    this.rendered = 0;
    if (this.usesGpuFast()) {
      const gmap = this.gbufStore.get(this.geomKey());
      if (gmap && gmap.size > 0) {
        this.repopulateGpuCacheFromGbuffers();
        return;
      }
    }
    this.paintBuffer();
    this.pump();
  }

  private pump(): void {
    if (!this.visible || !this.key) return;
    const gpuOnly = this.usesGpuFast();
    for (let i = 0; i < this.frames; i++) {
      const f = (this.frame + i) % this.frames;
      if (this.cache.has(f) || this.inflight.has(f)) continue;
      let sent: boolean;
      try {
        sent = this.pool.dispatch({
          id: ++this.reqId,
          key: this.key,
          scene: this.scene.id,
          cartridge: this.cartridge,
          frame: f,
          lightAz: this.lightAz,
          yawDeg: this.yawDeg,
          includeGbuffer: true,
          ...(gpuOnly ? { gbufferOnly: true } : {}),
        });
      } catch (e) {
        this.fail((e as Error).message);
        return;
      }
      if (!sent) return;
      this.inflight.add(f);
    }
  }

  private onFrame(m: FrameMsg): void {
    if (m.key !== this.key) { this.pump(); return; }
    this.inflight.delete(m.frame);
    if (m.error || !m.rgba) { this.fail(`frame ${m.frame}: ${m.error ?? 'no pixels'}`); return; }
    this.lastError = '';
    if (m.frames && m.frames !== this.frames) { this.frames = m.frames; this.frame = Math.min(this.frame, this.frames - 1); }
    if (m.gbuffer) {
      let gmap = this.gbufStore.get(this.geomKey());
      if (!gmap) {
        gmap = new Map();
        // Bound geometry cache to 6 scene/yaw pairs so memory stays tight
        if (this.gbufStore.size >= 6) this.gbufStore.delete(this.gbufStore.keys().next().value as string);
        this.gbufStore.set(this.geomKey(), gmap);
      }
      gmap.set(m.frame, { ...m.gbuffer, w: m.w, h: m.h });
    }
    if (this.usesGpuFast() && m.gbuffer) {
      const { rgba, ms } = this.shadeStoredGbufferGpu({ ...m.gbuffer, w: m.w, h: m.h }, this.cartridge, m.frame);
      const sha = m.frame === this.frame ? sha256Hex(rgba) : '';
      this.cache.set(m.frame, { img: new ImageData(new Uint8ClampedArray(rgba), m.w, m.h), sha, ms });
    } else {
      this.cache.set(m.frame, { img: new ImageData(new Uint8ClampedArray(m.rgba), m.w, m.h), sha: m.sha256 ?? '', ms: m.ms ?? 0 });
    }
    this.rendered++;
    if (m.kernel) this.kernelName = m.kernel;
    if (m.frame === this.frame) this.draw();
    this.paintBuffer(); this.pump();
  }

  private fail(msg: string): void { this.lastError = msg; this.status.className = 'note bad'; this.status.textContent = msg; }

  private shadeWildcardTakeB(gb: StoredGbuffer, frameIndex: number): ImageData {
    const cacheKey = `${this.geomKey()}|${frameIndex}|${this.wildcardCartridge}|${this.lightAz}|${this.environmentMode}|${this.usesGpuFast() ? 'gpu' : 'cpu'}`;
    const hit = this.wildcardCache.get(cacheKey);
    if (hit && !this.torchUV) return hit;
    let rgba: Uint8Array;
    if (this.gpuCtx.engine && this.effectiveComputeMode === 'gpu_fast') {
      rgba = this.shadeStoredGbufferGpu(gb, this.wildcardCartridge, frameIndex).rgba;
    } else {
      rgba = applyStyleCartridgeToGbuffer(
        this.wildcardCartridge,
        {
          width: gb.w,
          height: gb.h,
          diffuseRgba: gb.diffuseRgba,
          normalRgba: gb.normalRgba,
          partIds: gb.partIds,
          shadowMask: gb.shadowMask,
        },
        { ground: true, lightDir: lightDirFromAzimuth(this.lightAz), texelScale: gb.texelScale },
      ).rgba;
    }
    const img = new ImageData(new Uint8ClampedArray(rgba), gb.w, gb.h);
    if (!this.torchUV) {
      if (this.wildcardCache.size >= 96) this.wildcardCache.delete(this.wildcardCache.keys().next().value as string);
      this.wildcardCache.set(cacheKey, img);
    }
    return img;
  }

  private draw(): void {
    this.slider.max = String(Math.max(0, this.frames - 1)); this.slider.value = String(this.frame);
    this.frameLabel.textContent = `Frame ${String(this.frame).padStart(Math.max(2, String(this.frames).length), '0')} / ${this.frames}`;
    const c = this.cache.get(this.frame);
    if (!c || this.mirror) return;
    const gb = this.gbufStore.get(this.geomKey())?.get(this.frame);
    const gpuLive = this.usesGpuFast() && Boolean(gb);
    let basePixels = c.img.data;
    let ms = c.ms;
    if (gpuLive && gb && this.torchUV) {
      const liveGpu = this.shadeStoredGbufferGpu(gb, this.cartridge, this.frame);
      basePixels = new Uint8ClampedArray(liveGpu.rgba);
      ms = liveGpu.ms;
    }
    if (!c.sha) {
      c.sha = sha256Hex(new Uint8Array(basePixels.buffer, basePixels.byteOffset, basePixels.byteLength));
    }

    const [contrast, warmth] = this.grade();
    let skip2dPeel = false;
    let pixelsToBlit = basePixels;

    if (this.activePass !== 'cartridge_print' && gb) {
      // True 3D G-Buffer Exploded Pass (`Base Tone`, `3D Normals & Shadow`, `Cloth & Keypose`) — zero baked hatching/dots
      const truePass = renderGbufferExplodedPass(
        {
          width: gb.w,
          height: gb.h,
          diffuseRgba: gb.diffuseRgba,
          normalRgba: gb.normalRgba,
          partIds: gb.partIds,
          shadowMask: gb.shadowMask,
        },
        this.activePass,
        this.lightAz,
      );
      pixelsToBlit = new Uint8ClampedArray(truePass);
      skip2dPeel = true;
    } else if (this.wildcardActive && gb && this.activePass === 'cartridge_print') {
      const takeBImg = this.shadeWildcardTakeB(gb, this.frame);
      pixelsToBlit = compositeWildcardSplitRgba(basePixels, takeBImg.data, c.img.width, c.img.height, this.wildcardSplit) as Uint8ClampedArray<ArrayBuffer>;
      skip2dPeel = true;
    }

    const graded = contrast || warmth ? gradeRgba(pixelsToBlit, contrast, warmth) : pixelsToBlit;
    // WebGL2 `shadeGbuffer` already evaluates `uEnvMode` inside `PASS2_UBER_FRAG` on Cartridge Print, so avoid double-applying 2D env filter
    const skip2dEnv = gpuLive && this.activePass === 'cartridge_print' && !this.wildcardActive;
    this.blitPeeled(graded, c.img.width, c.img.height, skip2dPeel, skip2dEnv);
    this.lastSha = c.sha; this.shaOut.textContent = c.sha; this.canvas.dataset.sha256 = c.sha;
    const grade = contrast || warmth ? ` · graded on screen (contrast ${contrast}%, warmth ${warmth})` : '';
    const peel = this.activePass !== 'cartridge_print' ? ` · ${gb ? `true G-Buffer ${this.activePass}` : this.activePass}` : '';
    const wcNote = this.wildcardActive && this.activePass === 'cartridge_print' ? ` · Wildcard A/B vs ${this.wildcardCartridge}` : '';
    const backendLabel = gpuLive ? `WebGL2 GPU Fast (${ms.toFixed(1)} ms)` : `${ms.toFixed(0)} ms in the Monitor Worker`;
    this.receiptInfo.textContent = `${c.img.width}x${c.img.height} · frame ${this.frame} · ${backendLabel} · ${this.kernelName}${grade}${peel}${wcNote}`;
  }

  grade(): [number, number] { return [+this.contrastIn.value, +this.warmthIn.value]; }

  private resetLook(): void {
    this.lightIn.value = String((this.lightAz = -40)); this.yawIn.value = String((this.yawDeg = 0));
    this.contrastIn.value = this.warmthIn.value = '0';
    this.paintReadouts(); this.invalidate(); this.saveLook();
  }

  copy(text: string): void {
    this.copied = text;
    navigator.clipboard?.writeText(text).catch(() => {});
    this.log('info', text.startsWith('{') ? 'Zero-AI receipt copied' : 'Co-Direct prompt copied: paste it into your AI assistant');
  }

  collabPrompt(note = this.collabNote.value.trim()): string {
    const [contrast, warmth] = this.grade();
    return formatCollabPrompt(this.scene.id, this.scene.label, this.cartridge, this.lightAz, this.yawDeg, contrast, warmth, this.frame, this.frames, note);
  }

  private receiptText(): string { return JSON.stringify({ sha256: this.lastSha, scene: this.scene.id, cartridge: this.cartridge, frame: this.frame, ai_generated_pixels: 0 }); }

  /** Companion "Export Proof": download the graded frame on screen and copy its Zero-AI receipt (with pass + Detail + Environment). */
  exportProof(): string {
    const receipt = JSON.stringify({ ...JSON.parse(this.receiptText()), pass: this.activePass, detail: this.detail, grit: this.grit, environmentMode: this.environmentMode });
    this.download();
    this.copy(receipt);
    return receipt;
  }

  private paintBuffer(): void {
    const done = this.cache.size;
    this.bufferLabel.textContent = done >= this.frames ? `● ${this.frames} frames cached: smooth playback` : `baking ${done} / ${this.frames} frames…`;
    this.bufferLabel.className = done >= this.frames ? 'ok' : 'muted';
    if (!this.lastError) { this.status.className = 'note'; this.status.textContent = ''; }
  }

  private paintReadouts(): void {
    const c = STYLE_CARTRIDGES.find((x) => x.id === this.cartridge);
    this.cartTitle.textContent = c ? `${c.shortCode} · ${c.title}` : `Native look · ${this.scene.code} own shading`;
    for (const [id, b] of this.chips) {
      const on = id === this.cartridge;
      b.classList.toggle('on', on);
      if (on) {
        const legacy = b.closest('details.cart-legacy') as HTMLDetailsElement | null;
        if (legacy) legacy.open = true;
      }
    }
    this.onLightChange();
    this.lightVal.textContent = `${this.lightAz}°`; this.yawVal.textContent = this.scene.yaw ? `${this.yawDeg}°` : 'n/a';
    const [contrast, warmth] = this.grade();
    this.contrastVal.textContent = `${contrast > 0 ? '+' : ''}${contrast}%`; this.warmthVal.textContent = `${warmth > 0 ? '+' : ''}${warmth}`;
    this.hudTitle.textContent = `${this.scene.code} · ${this.outliner.store.find(this.sceneId)?.label ?? this.scene.label} · ${c ? c.title : 'native look'}`;
    this.refreshRecipeCard();
  }

  private download(): void {
    const name = `sakugra_${this.scene.id}_${this.cartridge}_f${String(this.frame).padStart(3, '0')}.png`;
    this.canvas.toBlob((blob) => {
      if (!blob) return;
      const href = URL.createObjectURL(blob);
      h('a', { href, download: name }).click();
      setTimeout(() => URL.revokeObjectURL(href), 4000);
    }, 'image/png');
  }

  private key_(e: KeyboardEvent): void {
    if (!this.el.classList.contains('active') || e.ctrlKey || e.metaKey || e.altKey) return;
    const t = e.target as HTMLElement | null;
    if (t && (t.isContentEditable || /^(TEXTAREA|SELECT|BUTTON)$/.test(t.tagName) || (t.tagName === 'INPUT' && (t as HTMLInputElement).type !== 'range'))) return;
    const map: Record<string, () => void> = { ' ': () => this.toggle(), ArrowLeft: () => this.seek(this.frame - 1), ArrowRight: () => this.seek(this.frame + 1), Home: () => this.seek(0), End: () => this.seek(this.frames - 1) };
    const fn = map[e.key];
    if (!fn) return;
    fn(); e.preventDefault();
  }
}
