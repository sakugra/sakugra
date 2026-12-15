/**
 * Studio page entry: starts the Render Kernel Worker, builds the 4-mode Sakugra Atelier shell
 * with the persistent Project Asset Bin, and exposes `window.cfRunRecipe` + `window.cfStudio`.
 * Also runs cleanly on a plain static server (disk features report "not connected").
 */
import { renderSakugraDividersMarkSvg } from '@sakugra/contracts';
import { mountAudioStemTimeline } from './ui/audioStemTimeline.ts';
import { ProjectAssetBin, type BinAsset } from './ui/assetBin.ts';
import { mountCompanion, opensWorkbench, type TickerEvent, type UiMode } from './ui/companionChrome.ts';
import { suppressNativeContextMenu } from './ui/contextMenu.ts';
import { CurveLabWorkspace } from './ui/curveLab.ts';
import { h, toBase64 } from './ui/dom.ts';
import { FEEDBACK_CSS, mountFeedbackDrawer } from './ui/feedbackDrawer.ts';
import { ForgeWorkspace } from './ui/forge.ts';
import { mountGlbRigPanel } from './ui/glbRigPanel.ts';
import { mountGpuStageViewport } from './ui/gpuStage.ts';
import { KernelClient } from './ui/kernelClient.ts';
import { MediaPipeClient } from './ui/mediapipeClient.ts';
import { mountMocapKeyposeBar } from './ui/mocapKeyposeBar.ts';
import { PortraitWorkspace } from './ui/portraitForge.ts';
import { ReviewWorkspace } from './ui/review.ts';
import { SceneMonitorWorkspace, type McpRenderEvent } from './ui/sceneMonitor.ts';
import { SketchPadOverlay } from './ui/sketchPadOverlay.ts';
import { StageDirectorWorkspace } from './ui/stageDirector.ts';
import { Studio } from './ui/studio.ts';
import { Viewport3D } from './ui/viewport3d.ts';
import { mountTargetBackendBar } from './ui/targetBackendBar.ts';

interface Workspace {
  id: string;
  title: string;
  el: HTMLElement;
  show?: () => void;
  hide?: () => void;
}

interface MonitorHooks {
  onMcpStep?: (ev: unknown, locked: boolean) => void;
  setBlenderStatus?: (status: unknown) => void;
  setCanvasLocked?: (locked: boolean, queuedCount: number) => void;
  showBinAsset?: (asset: BinAsset) => Promise<void> | void;
}

interface StageHooks {
  addBinAsset?: (asset: BinAsset) => Promise<void> | void;
}

interface RigHooks {
  loadBinAsset?: (asset: BinAsset) => void;
}

interface WebHooks {
  applyBinAsset?: (asset: BinAsset) => void;
}

interface GlbBakeLike {
  diffusePng: Uint8Array;
  width: number;
  height: number;
  diffuseSha256?: string;
  cartridgeId?: string;
}

type RigSubId = 'forge' | 'curves' | 'portrait';

function fromBase64(raw: string): Uint8Array {
  const b64 = raw.includes(',') ? raw.slice(raw.indexOf(',') + 1) : raw;
  const binStr = atob(b64);
  const out = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) out[i] = binStr.charCodeAt(i);
  return out;
}

const kernel = new KernelClient(() => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
const app = new Studio(kernel);
const globals = window as unknown as {
  cfRunRecipe: (recipe: string, withFiles?: boolean) => ReturnType<KernelClient['bake']>;
  cfStudio: Record<string, unknown>;
};
globals.cfRunRecipe = (recipe, withFiles = false) => kernel.bake(recipe, withFiles);
globals.cfStudio = { kernel, app };

function build(): void {
  suppressNativeContextMenu();
  const forge = new ForgeWorkspace(app);
  const curves = new CurveLabWorkspace(app);
  const mediapipe = new MediaPipeClient(() => new Worker(new URL('./mediapipe.worker.ts', import.meta.url), { type: 'module' }), 'face');
  const portrait = new PortraitWorkspace(app, mediapipe);
  const review = new ReviewWorkspace(app);
  const stage = new StageDirectorWorkspace(app);
  const monitor = new SceneMonitorWorkspace(
    () => new Worker(new URL('./monitor.worker.ts', import.meta.url), { type: 'module' }),
    (id) => (globals.cfStudio.open as (id: string) => void)(id),
  );
  const monitorHooks = monitor as unknown as MonitorHooks;
  const stageHooks = stage as unknown as StageHooks;
  const forgeHooks = forge as unknown as RigHooks;
  const curvesHooks = curves as unknown as RigHooks;
  const sketchPad = new SketchPadOverlay({
    stage: monitor.el.querySelector<HTMLElement>('.mon-stage')!,
    target: monitor.el.querySelector<HTMLCanvasElement>('[data-monitor-canvas]')!,
    lightAz: () => monitor.lightAz,
  });
  monitor.onLightChange = () => sketchPad.refresh();
  const companion = mountCompanion({
    monitor,
    sketchPad,
    token: () => app.api.session?.token,
    canvasLocked: () => app.canvasLocked,
    onMode: (m) => {
      if (m === 'companion' && current && current !== monitor) openById('monitor');
    },
  });
  monitor.el.querySelector('.mon-view')?.append(companion.el);

  const expSpriteBtn = h('button', { type: 'button', class: 'on', 'data-export-mode': 'sprites', text: 'Sprite & Godot Export' });
  let exportMode: 'sprites' | 'web' = 'sprites';
  const setExportMode = (m: 'sprites' | 'web'): void => {
    exportMode = m;
    review.el.classList.toggle('ws-review-cols-hidden', m === 'web');
    expSpriteBtn.classList.toggle('on', m === 'sprites');
  };
  expSpriteBtn.onclick = () => {
    setExportMode('sprites');
    globals.cfStudio.workspace = 'review';
  };
  review.el.style.gridTemplateRows = 'auto minmax(0, 1fr)';
  review.el.prepend(h('div', { class: 'xr-modes', style: 'grid-column:1/-1;margin-bottom:4px' }, expSpriteBtn));

  const mocapHost = h('details', { 'data-mocap-keypose-drawer': '', open: true }, h('summary', { text: 'Sakuga Video-to-Keypose Scrubber' }));
  (curves.el.querySelectorAll('.col')[2] ?? curves.el).append(mocapHost);
  const mocapKeyposes = mountMocapKeyposeBar(mocapHost);
  const audioHost = h('details', { 'data-audio-stem-drawer': '' }, h('summary', { text: 'S0-S5 Audio Stem & S2 Vacuum Lanes' }));
  (stage.el.querySelector('.stg-fx-list, .stg-outliner-list') ?? stage.el).append(audioHost);
  const audioTimeline = mountAudioStemTimeline(audioHost, { onSeek: (t) => stage.setTime(t) });

  try {
    const viewport = new Viewport3D(app);
    forge.viewportHost.append(viewport.el);
    globals.cfStudio.viewport = viewport;
  } catch (e) {
    forge.viewportHost.append(h('div', { class: 'na', 'data-viewport-off': '', text: `3D viewport off: ${(e as Error).message}` }));
  }
  const gpuDrawer = h('details', { 'data-gpu-stage-drawer': '' }, h('summary', { text: '60fps WebGL2 Cartridge Stage' }));
  forge.viewportHost.append(gpuDrawer);
  globals.cfStudio.gpuStage = mountGpuStageViewport(gpuDrawer);

  // Mode 2 composite workspace hosting forge / curves / portrait under a slim sub-tool bar
  const rigWorkspaces: Record<RigSubId, Workspace> = { forge, curves, portrait };
  let activeRigSub: RigSubId = 'forge';
  const rigSubBtns = new Map<RigSubId, HTMLButtonElement>();
  const rigSubNav = h('div', { class: 'rig-subnav', role: 'tablist' });
  const rigSubHost = h('div', { class: 'rig-subhost' }, forge.el, curves.el, portrait.el);
  const rigEl = h('div', { class: 'workspace ws-rig', 'data-workspace': 'rig' }, rigSubNav, rigSubHost);
  let current: Workspace | null = null;
  const rigWs: Workspace = {
    id: 'rig',
    title: 'Rig, Head & Mocap',
    el: rigEl,
    show: () => {
      const sub = rigWorkspaces[activeRigSub];
      sub.el.classList.add('active');
      sub.show?.();
    },
    hide: () => {
      const sub = rigWorkspaces[activeRigSub];
      sub.hide?.();
      sub.el.classList.remove('active');
    },
  };

  const setRigSub = (subId: RigSubId): void => {
    const prev = rigWorkspaces[activeRigSub];
    const next = rigWorkspaces[subId];
    if (activeRigSub !== subId && current === rigWs) {
      prev.hide?.();
      prev.el.classList.remove('active');
    }
    activeRigSub = subId;
    for (const [id, btn] of rigSubBtns) {
      const on = id === subId;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-selected', String(on));
    }
    if (current === rigWs) {
      next.el.classList.add('active');
      next.show?.();
      globals.cfStudio.workspace = subId;
    }
  };

  const rigSubDefs: [RigSubId, string][] = [
    ['forge', '3D .GLB & Sprite Paint'],
    ['curves', 'Video-to-Keypose Mocap'],
    ['portrait', '3D Head & Portrait Sculpt'],
  ];
  for (const [id, label] of rigSubDefs) {
    const btn = h('button', {
      type: 'button',
      role: 'tab',
      class: id === activeRigSub ? 'on' : '',
      'aria-selected': String(id === activeRigSub),
      'data-rig-subtool': id,
      text: label,
      onclick: () => setRigSub(id),
    });
    rigSubBtns.set(id, btn);
    rigSubNav.append(btn);
  }

  let glbRig!: ReturnType<typeof mountGlbRigPanel>;
  const openById = (id: string): void => {
    if (id === 'portals') return;
    // every Mode 2-4 surface lives in the Advanced Workbench: opening one leaves the Companion View
    if (opensWorkbench(id) && companion.getUiMode() !== 'workbench') companion.setUiMode('workbench');
    if (id === 'monitor' || id === 'lookdev') return open(monitor);
    if (id === 'rig' || id === 'forge') {
      setRigSub('forge');
      return open(rigWs);
    }
    if (id === 'curves' || id === 'mocap') {
      setRigSub('curves');
      return open(rigWs);
    }
    if (id === 'portrait' || id === 'head') {
      setRigSub('portrait');
      return open(rigWs);
    }
    if (id === 'stage' || id === 'cuts') return open(stage);
    if (id === 'review' || id === 'export') {
      setExportMode('sprites');
      return open(review);
    }
    if (id === 'web') {
      setExportMode('web');
      open(review);
      globals.cfStudio.workspace = 'web';
    }
  };

  const routeBinAsset = (asset: BinAsset, target?: 'active' | 'lookdev' | 'rig' | 'stage' | 'web'): void => {
    const curWs = String(globals.cfStudio.workspace ?? 'monitor');
    const dest =
      target && target !== 'active'
        ? target
        : curWs === 'stage'
          ? 'stage'
          : curWs === 'web'
            ? 'web'
            : curWs === 'forge' || curWs === 'curves' || curWs === 'portrait'
              ? 'rig'
              : 'lookdev';

    if (dest === 'stage') {
      openById('stage');
      void stageHooks.addBinAsset?.(asset);
      return;
    }
    if (dest === 'web') {
      openById('web');
      return;
    }
    if (dest === 'rig') {
      if (asset.kind === 'glb' || asset.kind === 'head_part') {
        openById('forge');
        if (asset.glbBytes) void glbRig.loadGlbBytes(asset.glbBytes, asset.name);
        return;
      }
      if (asset.kind === 'video') {
        openById('curves');
        curvesHooks.loadBinAsset?.(asset);
        return;
      }
      openById('forge');
      forgeHooks.loadBinAsset?.(asset);
      return;
    }
    openById('monitor');
    const mcpEv = asset.meta?.mcpEvent as McpRenderEvent | undefined;
    if (mcpEv) {
      void monitor.showMcpRender(mcpEv).catch((e: unknown) => monitor.log('info', `mcp_render: ${String((e as Error).message ?? e)}`));
    } else {
      void Promise.resolve(monitorHooks.showBinAsset?.(asset)).catch((e: unknown) => monitor.log('info', `bin: ${String((e as Error).message ?? e)}`));
    }
  };

  const bin = new ProjectAssetBin({
    onUseAsset: (asset, target) => routeBinAsset(asset, target),
    onQueueApply: (asset) => monitor.log('info', `Applied queued asset: ${asset.name}`),
  });
  app.setBin(bin);

  type MountGlbFn = (host: HTMLElement, opts?: { onBake?: (res: GlbBakeLike) => void }) => ReturnType<typeof mountGlbRigPanel>;
  glbRig = (mountGlbRigPanel as unknown as MountGlbFn)(forge.glbHost, {
    onBake: (res) => {
      bin.register({
        name: `${glbRig.sourceLabel || 'rig'}_${res.cartridgeId ?? 'sheet'}.png`,
        kind: 'sprite',
        source: 'glb_baker',
        format: 'png',
        width: res.width,
        height: res.height,
        bytes: res.diffusePng.byteLength,
        pngBase64: toBase64(res.diffusePng),
        sha256: res.diffuseSha256,
      });
    },
  });

  // Mode 1 cartridge picks drive the Forge X-Ray / Exploded Pass deck too ('native' = its own auto hot-swap)
  monitor.onCartridge = (id) => forge.xrayDeck.setCartridge(id === 'native' ? undefined : id);

  Object.assign(globals.cfStudio, {
    monitor,
    forge,
    curves,
    portrait,
    review,
    stage,
    mediapipe,
    glbRig,
    mocapKeyposes,
    audioTimeline,
    bin,
    xray: forge.xrayDeck,
    setCanvasLocked: (v: boolean) => app.setCanvasLocked(v),
    canvasLocked: () => app.canvasLocked,
    companion,
    setUiMode: (m: UiMode) => companion.setUiMode(m),
    getUiMode: () => companion.getUiMode(),
  });

  const seal = document.querySelector('[data-studio-brand] .brand-seal');
  if (seal) seal.innerHTML = renderSakugraDividersMarkSvg({ size: 24, theme: 'light', rounded: false });
  const tabs = document.getElementById('tabs')!;
  const main = document.getElementById('app')!;
  main.classList.add('studio-shell');
  const modesHost = h('div', { class: 'studio-modes', id: 'modes' });
  main.append(bin.el, modesHost);

  const status = document.getElementById('status')!;
  const server = document.getElementById('server')!;
  const aiPill = h('span', { class: 'ai-pill', 'data-ai-link': '', title: 'Live MCP link (stage_apply / studio_command / mcp_render)', text: '● AI Link' });
  server.after(aiPill);
  const lockBtn = h('button', {
    type: 'button',
    class: 'lock-pill',
    'data-lock-canvas': '',
    title: 'Lock canvas so incoming AI renders queue in Project Asset Bin instead of overwriting your canvas',
    onclick: () => app.setCanvasLocked(!app.canvasLocked),
  });
  aiPill.before(lockBtn);
  const blenderPill = monitor.el.querySelector('[data-blender-pill]');
  if (blenderPill) lockBtn.before(blenderPill);
  const targetBar = mountTargetBackendBar(lockBtn.parentElement ?? document.body);
  lockBtn.before(targetBar.element);
  globals.cfStudio.targetBackend = targetBar;
  const syncLockUi = (): void => {
    const queued = bin.queuedItems().length;
    const locked = app.canvasLocked;
    lockBtn.classList.toggle('locked', locked);
    lockBtn.setAttribute('aria-pressed', String(locked));
    lockBtn.textContent = locked ? (queued > 0 ? `🔒 Canvas Locked (${queued} queued)` : '🔒 Canvas Locked') : '🔓 Lock Canvas';
    monitorHooks.setCanvasLocked?.(locked, queued);
  };
  app.on(['lock', 'bin'], syncLockUi);
  syncLockUi();

  const openFeedback = (): void => (globals.cfStudio.feedback as { open: () => void } | undefined)?.open();
  aiPill.after(h('button', { type: 'button', class: 'beta-pill', 'data-open-beta': '', title: 'Early-Access Open Beta — click to report rough edges or request features', text: 'OPEN BETA', onclick: openFeedback }));
  window.addEventListener('pagehide', () => monitor.dispose(), { once: true });

  let aiPulse = 0;
  const pulseAi = (): void => {
    aiPill.classList.add('live', 'pulse');
    clearTimeout(aiPulse);
    aiPulse = window.setTimeout(() => aiPill.classList.remove('pulse'), 2400);
  };

  const isDesktop = new URLSearchParams(location.search).get('desktop') === '1';
  const desktopPill = isDesktop ? document.createElement('button') : null;
  if (desktopPill) {
    server.hidden = true;
    desktopPill.type = 'button';
    desktopPill.className = 'desktop-pill';
    desktopPill.hidden = true;
    desktopPill.addEventListener('click', () => void navigator.clipboard?.writeText(app.api.session?.export_root ?? '').catch(() => {}));
    server.after(desktopPill);
    desktopPill.after(h('a', { class: 'desktop-pill', href: '/atelier?desktop=1', 'data-desktop-quickstart': '', text: 'Quickstart' }));
  }

  const buttons = new Map<string, HTMLButtonElement>();
  const open = (ws: Workspace): void => {
    if (current !== ws) {
      current?.hide?.();
      current?.el.classList.remove('active');
      current = ws;
      ws.el.classList.add('active');
      for (const [id, b] of buttons) b.setAttribute('aria-selected', String(id === ws.id));
      ws.show?.();
    }
    globals.cfStudio.workspace = ws === rigWs ? activeRigSub : ws === review ? (exportMode === 'web' ? 'web' : 'review') : ws.id;
  };

  const modes: { ws: Workspace; label: string }[] = [
    { ws: monitor, label: '1 · Live AI & Look-Dev' },
    { ws: rigWs, label: '2 · Rig, Head & Mocap' },
    { ws: stage, label: '3 · Stage & Cuts' },
    { ws: review, label: '4 · Web & Export' },
  ];
  for (const m of modes) {
    const b = h('button', { role: 'tab', 'data-tab': m.ws.id, title: m.ws.title, text: m.label, onclick: () => open(m.ws) });
    buttons.set(m.ws.id, b);
    tabs.append(b);
    modesHost.append(m.ws.el);
  }
  globals.cfStudio.open = openById;

  companion.setUiMode(companion.getUiMode());
  // the plain browser page still opens on Forge, which (like any Mode 2-4 id) brings up the Workbench
  openById(isDesktop ? 'monitor' : 'forge');

  globals.cfStudio.feedback = mountFeedbackDrawer({
    host: document.getElementById('bar')!,
    css: FEEDBACK_CSS,
    token: () => app.api.session?.token,
    context: () => ({ activeTab: String(globals.cfStudio.workspace ?? current?.id ?? ''), cartridgeId: app.recipeId }),
    specialization: () => {
      const s = monitor.state();
      const cartridgeId = s.cartridge === 'native' ? undefined : s.cartridge;
      return { intent: `monitor_${s.scene}`.slice(0, 64), cartridgeId, beforeParams: { lightAz: -40, yawDeg: 0 }, afterParams: { lightAz: monitor.lightAz, yawDeg: monitor.yawDeg } };
    },
  });
  document.getElementById('bar')!.append(companion.toggle);

  app.on(['status', 'done'], () => {
    const d = app.done;
    status.className = app.error ? 'bad' : d ? 'ok' : 'muted';
    status.textContent = app.error
      ? `${app.ref}: ${app.error}`
      : d
        ? `${d.ref}: ${d.cells} cells in ${Math.round(d.ms)} ms inside ${d.scope}`
        : `${app.ref}: ${app.stage === 'cells' ? `rendering cells ${app.progress[0]}/${app.progress[1]}` : app.stage}`;
  });

  const applyLivePayload = (rawData: string): void => {
    try {
      const rawMsg = JSON.parse(rawData) as Record<string, unknown> & {
        type?: string;
        doc?: import('@sakugra/contracts').StageSceneDoc;
        workspace?: string;
        recipe?: string;
        state?: Record<string, unknown> & { type?: string; doc?: import('@sakugra/contracts').StageSceneDoc; workspace?: string; recipe?: string };
      };
      const msg = rawMsg.type === 'hello' && rawMsg.state ? rawMsg.state : rawMsg;
      if (msg.type && msg.type !== 'hello' && msg.type !== 'director_state') companion.ticker(msg as TickerEvent);
      if (msg.type === 'director_state' && msg.state && typeof msg.state === 'object') {
        pulseAi();
        companion.applyDirectorState(msg.state as Record<string, unknown>);
      } else if (msg.type === 'mcp_step') {
        pulseAi();
        monitorHooks.onMcpStep?.(msg, app.canvasLocked);
        if (!app.canvasLocked && (msg as { tool?: string }).tool !== 'sakugra_render_xray_showcase') openById('monitor');
      } else if (msg.type === 'mcp_render') {
        pulseAi();
        const ev = msg as unknown as McpRenderEvent;
        bin.register({
          name: ev.title || ev.tool || 'MCP Render',
          kind: 'sprite',
          source: 'mcp_ai',
          format: 'png',
          width: ev.width,
          height: ev.height,
          pngBase64: ev.pngBase64,
          sha256: ev.sha256,
          queued: app.canvasLocked,
          meta: { mcpEvent: msg },
        });
        if (app.canvasLocked) {
          syncLockUi();
        } else {
          if (ev.tool !== 'sakugra_render_xray_showcase') openById('monitor');
          void monitor.showMcpRender(ev).catch((e: unknown) => monitor.log('info', `mcp_render: ${String((e as Error).message ?? e)}`));
        }
      } else if (msg.type === 'blender_push') {
        pulseAi();
        const raw = msg as {
          asset?: { name?: string; format?: string; dataBase64?: string; glbBase64?: string; pngBase64?: string; sha256?: string; width?: number; height?: number; bytes?: number };
          name?: string;
          format?: string;
          dataBase64?: string;
          glbBase64?: string;
          pngBase64?: string;
          sha256?: string;
          width?: number;
          height?: number;
          bytes?: number;
          status?: unknown;
        };
        const bp = raw.asset ?? raw;
        const fmt = (bp.format || (bp.glbBase64 ? 'glb' : 'png')).toLowerCase();
        const isGlb = fmt === 'glb' || Boolean(bp.glbBase64);
        const isObj = fmt === 'obj';
        const glbB64 = bp.glbBase64 ?? (isGlb ? bp.dataBase64 : undefined);
        const pngB64 = bp.pngBase64 ?? (fmt === 'png' ? bp.dataBase64 : undefined);
        const rawName = bp.name || (isGlb ? 'blender_push.glb' : isObj ? 'blender_push.obj' : 'blender_push.png');
        const assetName = rawName.includes('.') ? rawName : `${rawName}.${fmt}`;
        const asset = bin.register({
          name: assetName,
          kind: isGlb ? 'glb' : isObj ? 'obj' : 'sprite',
          source: 'blender_bridge',
          format: fmt,
          width: bp.width,
          height: bp.height,
          bytes: bp.bytes,
          pngBase64: pngB64,
          glbBytes: glbB64 ? fromBase64(glbB64) : undefined,
          objText: isObj && bp.dataBase64 ? atob(bp.dataBase64) : undefined,
          sha256: bp.sha256,
          queued: app.canvasLocked,
        });
        if (raw.status !== undefined) monitorHooks.setBlenderStatus?.(raw.status);
        if (app.canvasLocked) syncLockUi();
        else if (!isGlb && !isObj && asset.pngBase64) void monitorHooks.showBinAsset?.(asset);
      } else if (msg.type === 'blender_live_state' || msg.type === 'blender_plate') {
        // Lightweight co-work sync: keep the latest state on cfStudio and refresh the bridge badge; no Asset Bin churn.
        const { type, ...rest } = msg as { type: string; status?: unknown };
        (globals.cfStudio.blenderLive as Record<string, unknown> | undefined) ??= {};
        Object.assign(globals.cfStudio.blenderLive as Record<string, unknown>, type === 'blender_plate' ? { plate: rest, plateAt: Date.now() } : { state: rest });
        if (rest.status !== undefined) monitorHooks.setBlenderStatus?.(rest.status);
        if (type === 'blender_plate') pulseAi();
      } else if (msg.type === 'head_sculpt_ready') {
        pulseAi();
        type HeadPartPayload = { part?: string; role?: string; filename?: string; name?: string; format?: string; glbBase64?: string; pngBase64?: string; sha256?: string; bytes?: number };
        const hs = msg as {
          assets?: HeadPartPayload[];
          head?: HeadPartPayload;
          hair_cap?: HeadPartPayload;
          beard?: HeadPartPayload;
        };
        const parts: HeadPartPayload[] =
          hs.assets ??
          (['head', 'hair_cap', 'beard'] as const).flatMap((role): HeadPartPayload[] => (hs[role] ? [{ role, ...hs[role] }] : []));
        for (const p of parts) {
          if (!p.glbBase64 && !p.pngBase64) continue;
          const partRole = p.part ?? p.role ?? 'head_part';
          bin.register({
            name: p.filename || p.name || `${partRole}.glb`,
            kind: 'head_part',
            source: 'head_sculpt',
            format: p.format || 'glb',
            bytes: p.bytes,
            glbBytes: p.glbBase64 ? fromBase64(p.glbBase64) : undefined,
            pngBase64: p.pngBase64,
            sha256: p.sha256,
            meta: { part: partRole },
          });
        }
      } else if (msg.type === 'stage_apply' && msg.doc) {
        if (!app.canvasLocked) {
          stage.setScene(msg.doc);
          monitor.log('stage_apply', `${msg.doc.title}: ${msg.doc.cameraCuts.length} cuts, ${msg.doc.duration.toFixed(1)} s`, 'stage');
          pulseAi();
          openById('stage');
        } else {
          monitor.log('stage_apply', `queued while locked: ${msg.doc.title}`, 'stage');
        }
      } else if (msg.type === 'xray_apply' && msg.spec) {
        openById('forge');
        if (forge.xrayDeck.applySpec(msg.spec)) {
          monitor.log('info', `xray_apply · ${forge.xrayDeck.spec.format} ${forge.xrayDeck.spec.aspect}`, 'forge');
          pulseAi();
        }
      } else if (msg.type === 'studio_command') {
        if (msg.recipe) app.setRecipe(msg.recipe);
        monitor.log('studio_command', [msg.workspace && `open ${msg.workspace}`, msg.recipe && `recipe ${msg.recipe}`].filter(Boolean).join(' · ') || 'command', msg.workspace);
        pulseAi();
        if (msg.workspace) openById(msg.workspace);
      }
    } catch {
      // ignore malformed event payload
    }
  };

  let liveEvents: EventSource | null = null;
  const connectLiveEvents = (): boolean => {
    if (!app.api.connected || !app.api.session || liveEvents || typeof EventSource === 'undefined') return Boolean(liveEvents);
    try {
      const es = new EventSource(`/api/events?token=${encodeURIComponent(app.api.session.token)}`);
      liveEvents = es;
      es.addEventListener('message', (ev) => applyLivePayload(String(ev.data)));
      es.addEventListener('error', () => {
        if (es.readyState === EventSource.CLOSED) liveEvents = null;
      });
      window.addEventListener(
        'pagehide',
        () => {
          es.close();
          liveEvents = null;
        },
        { once: true },
      );
      return true;
    } catch {
      liveEvents = null;
      return false;
    }
  };
  globals.cfStudio.connectLiveEvents = connectLiveEvents;

  let liveWs: WebSocket | null = null;
  const connectLiveWs = (): boolean => {
    if (!app.api.connected || !app.api.session || liveWs || typeof WebSocket === 'undefined') return Boolean(liveWs);
    try {
      const ws = new WebSocket(`ws://${location.host}/api/ws?token=${encodeURIComponent(app.api.session.token)}`);
      liveWs = ws;
      ws.addEventListener('message', (ev) => applyLivePayload(String(ev.data)));
      ws.addEventListener('close', () => {
        liveWs = null;
      });
      return true;
    } catch {
      liveWs = null;
      return false;
    }
  };
  globals.cfStudio.connectLiveWs = connectLiveWs;

  // Co-work: queue an allowlisted command for Blender (server validates; Blender polls GET /api/bridge/commands).
  globals.cfStudio.blenderCommand = async (type: string, params: Record<string, unknown> = {}): Promise<unknown> => {
    const token = app.api.session?.token;
    if (!token) throw new Error('studio session not connected');
    const r = await fetch('/api/bridge/command', { method: 'POST', headers: { 'content-type': 'application/json', 'x-sakugra-token': token }, body: JSON.stringify({ type, params }) });
    return r.json();
  };
  for (const [name, type] of [['blenderSetCamera', 'set_camera'], ['blenderSetLights', 'set_lights'], ['blenderSetFrame', 'set_frame'], ['blenderCapturePlate', 'capture_viewport_plate']] as const) {
    globals.cfStudio[name] = (params?: Record<string, unknown>) => (globals.cfStudio.blenderCommand as (t: string, p?: Record<string, unknown>) => Promise<unknown>)(type, params);
  }

  app.on('server', () => {
    server.className = app.api.connected ? 'ok' : 'na';
    server.textContent = app.api.connected ? `server 127.0.0.1:${app.api.session?.port} (token held)` : 'disk export off';
    server.title = app.api.connected ? `export root: ${app.api.session?.export_root}` : app.api.reason;
    if (desktopPill) {
      desktopPill.hidden = !app.api.connected;
      const rootParts = String(app.api.session?.export_root ?? '').replace(/\\/g, '/').split('/').filter(Boolean);
      const shortRoot = rootParts.length > 2 ? `\u2026/${rootParts.slice(-2).join('/')}` : (app.api.session?.export_root ?? '');
      desktopPill.textContent = `desktop :${app.api.session?.port} \u00b7 ${shortRoot}`;
      desktopPill.title = `Copy export folder path: ${app.api.session?.export_root}`;
    }
    if (app.api.connected) {
      void monitor.outliner.store.connect(app.api);
      connectLiveEvents();
      if (location.search.includes('live_ws=1')) connectLiveWs();
      void fetch('/api/bridge/status', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((st) => {
          if (st) monitorHooks.setBlenderStatus?.(st);
        })
        .catch(() => {});
      void fetch('/api/director-state', { cache: 'no-store' })
        .then((r) => (r.ok ? r.json() : null))
        .then((d: { state?: Record<string, unknown> } | null) => {
          const st = d?.state;
          if (st && (Number(st.detailSeq ?? 0) > 0 || st.lastLlmStep != null || st.cartridgeId != null || st.workflowState != null)) {
            companion.hydrateDirectorState(st);
          }
        })
        .catch(() => {});
    }
  });
}

try {
  build();
  void app.init().catch((e: unknown) => {
    document.getElementById('status')!.textContent = `worker error: ${String((e as Error).message ?? e)}`;
    document.getElementById('status')!.className = 'bad';
  });
} catch (e) {
  console.error(e);
  document.getElementById('status')!.textContent = `page error: ${String(e)}`;
}
