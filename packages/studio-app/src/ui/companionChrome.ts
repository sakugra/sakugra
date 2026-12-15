/**
 * Compact Second-Screen Companion Live Viewer (default desktop launch, ~560x820 beside Blender 5.3):
 * live AI activity ticker, 1-click 3-Mode Environment bar (`Dry Rag · Wet Night · Raking Torch`),
 * `ComputeMode` (`GPU Fast` vs. `CPU Bit-Exact`) + fallback pill, Touchpoint #1 `Wildcard A/B` counter-pitch,
 * 4-Stage Exploded Pass scrub + Export Proof, 5-stop Detail slider, 1-line steering prompt, and the
 * 'Advanced Workbench (Beta)' toggle, under the Workflow & approval Stage Rail (takes, grit, draw over, lock).
 * `body[data-ui-mode]` drives the CSS; all four workspaces stay mounted.
 */
import {
  COMPANION_ENVIRONMENT_MODES,
  COMPUTE_MODES,
  DETAIL_DEFAULT,
  GRIT_DEFAULT,
  SAKUGRA_WORKFLOW_KINDS,
  STAGE_GATE_LABELS,
  STYLE_CARTRIDGES,
  WORKFLOW_LABELS,
  activeStageId,
  approveWorkflowStage,
  clampPercent,
  compileDetailProfile,
  createInitialWorkflowState,
  resolveEffectiveComputeMode,
  validateSketchDocument,
  validateWorkflowStageState,
  type CompanionEnvironmentMode,
  type ComputeCapabilities,
  type ComputeMode,
  type EffectiveComputeMode,
  type SakugraWorkflowKind,
  type SketchDocument,
  type WorkflowStageState,
} from '@sakugra/contracts';
import { clear, h } from './dom.ts';
import { resolveWildcardPair } from './liveLookDirector.ts';
import { GLASSBOX_PASSES, GLASSBOX_PASS_LABELS, type GlassBoxPassId } from './sceneMonitorOutliner.ts';
import type { SceneMonitorWorkspace } from './sceneMonitor.ts';
import type { SketchPadOverlay } from './sketchPadOverlay.ts';

export type UiMode = 'companion' | 'workbench';
export const BETA_WORKBENCH_KEY = 'sakugra.betaWorkbench';
export const COMPUTE_MODE_KEY = 'sakugra.computeMode';
export const COMPUTE_MODE_EVENT = 'sakugra:compute-mode';

export const ENVIRONMENT_LABELS: Readonly<Record<CompanionEnvironmentMode, string>> = {
  dry_rag: 'Dry Rag',
  wet_night: 'Wet Night',
  raking_torch: 'Raking Torch',
};

/** `cfStudio.open(id)` ids that live only in the Advanced Workbench (everything but Mode 1 monitor / lookdev). */
const WORKBENCH_IDS = new Set(['rig', 'forge', 'curves', 'mocap', 'portrait', 'head', 'stage', 'cuts', 'review', 'export', 'web']);
export const opensWorkbench = (id: string): boolean => WORKBENCH_IDS.has(id);

/** The stored preference is ignored on purpose: a relaunch always lands in the Live Viewer. */
export function initialUiMode(search: string, _stored: string | null): UiMode {
  const q = new URLSearchParams(search);
  return q.get('beta') === '1' || q.get('workbench') === '1' ? 'workbench' : 'companion';
}

export function parseStoredComputeMode(raw: string | null | undefined): ComputeMode {
  return raw && (COMPUTE_MODES as readonly string[]).includes(raw) ? (raw as ComputeMode) : 'gpu_fast';
}

/** Probe hardware WebGL2/WebGPU capability safely across browsers and headless/Node DOMs. */
export function probeHardwareGpu(): Pick<ComputeCapabilities, 'webgl2' | 'webgpu' | 'softwareRasterizer' | 'gpuAdapterName'> {
  let webgl2 = false;
  let softwareRasterizer = false;
  let gpuAdapterName = 'cpu';
  try {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const cv = document.createElement('canvas');
      const gl = typeof cv.getContext === 'function' ? (cv.getContext('webgl2') as WebGL2RenderingContext | null) : null;
      if (gl) {
        webgl2 = true;
        const dbg = typeof gl.getExtension === 'function' ? gl.getExtension('WEBGL_debug_renderer_info') : null;
        const renderer = String(
          dbg && typeof gl.getParameter === 'function'
            ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
            : typeof gl.getParameter === 'function'
              ? gl.getParameter(gl.RENDERER)
              : 'webgl2',
        );
        gpuAdapterName = renderer || 'webgl2';
        softwareRasterizer = /swiftshader|llvmpipe|software|softpipe|lavapipe|microsoft basic render/i.test(renderer);
      }
    }
  } catch {
    // headless or restricted DOM
  }
  const webgpu = typeof navigator !== 'undefined' && 'gpu' in navigator;
  return { webgl2, webgpu, softwareRasterizer, gpuAdapterName };
}

/** 'Balanced · 55', 'Fine Burin · 80 · 2x Ink'. */
export function detailStopLabel(detail: number): string {
  const p = compileDetailProfile(detail);
  return `${p.label} · ${p.detail}${p.autoUpscale2x ? ' · 2x Ink' : ''}`;
}

export interface TunedLlmPromptOptions {
  cartridgeId: string;
  detail: number;
  activePass: GlassBoxPassId;
  note: string;
  environmentMode?: CompanionEnvironmentMode;
  computeMode?: ComputeMode;
  effectiveComputeMode?: EffectiveComputeMode;
  wildcardCounterPitch?: boolean;
}

export function tunedLlmPrompt(o: TunedLlmPromptOptions): string {
  const p = compileDetailProfile(o.detail);
  const c = STYLE_CARTRIDGES.find((x) => x.id === o.cartridgeId);
  const lines = [
    'You are co-directing a Sakugra Atelier plate: deterministic 3D-to-2D rigs and cartridge passes only, 0 AI-generated pixels.',
    `Active cartridge: ${c ? `${c.shortCode} · ${c.title} (${c.id})` : `${o.cartridgeId} (native look)`}`,
    `Detail: ${detailStopLabel(o.detail)}. ${p.promptDirective}`,
    `Exploded pass in view: ${GLASSBOX_PASS_LABELS[o.activePass]}`,
  ];
  if (o.environmentMode) {
    lines.push(`Environment feel: ${ENVIRONMENT_LABELS[o.environmentMode]} (${o.environmentMode}).`);
  }
  if (o.computeMode) {
    const eff = o.effectiveComputeMode ?? (o.computeMode === 'cpu_exact' ? 'cpu_exact' : 'gpu_fast');
    const fb = o.computeMode !== 'cpu_exact' && eff === 'cpu_exact' ? ' (GPU fallback -> CPU Bit-Exact)' : '';
    lines.push(`Compute mode: ${eff === 'gpu_fast' ? 'GPU Fast' : 'CPU Bit-Exact'}${fb}.`);
  }
  if (o.wildcardCounterPitch) {
    lines.push(
      'Touchpoint #1 Wildcard Counter-Pitch: ON — call sakugra_direct with a parallel B10-arches-style high-contrast creative counter-pitch alongside the primary look before locking Touchpoint #2.',
    );
  }
  lines.push(
    `Restraint Law: 1 hero cartridge + at most 1-2 accents, >= ${Math.round(p.minNegativeSpaceRatio * 100)}% negative space.`,
    `User note: ${o.note.trim() || '(none)'}`,
    'Reply with the next Sakugra MCP call and one line on what you trimmed and why.',
  );
  return lines.join('\n');
}

export interface TickerEvent {
  type?: string;
  tool?: string;
  cartridgeId?: string;
  label?: string;
  title?: string;
  whyWeTrimmedThis?: string;
  sha256?: string;
  ai_generated_pixels?: number;
}

export function tickerLine(ev: TickerEvent): string {
  return [ev.tool ?? ev.type ?? 'AI', ev.cartridgeId, ev.label ?? ev.title, ev.whyWeTrimmedThis && `Trimmed: ${ev.whyWeTrimmedThis}`].filter(Boolean).join(' · ');
}

export interface CompanionHost {
  monitor: SceneMonitorWorkspace;
  token: () => string | undefined;
  canvasLocked: () => boolean;
  /** Called after every mode switch (main opens the monitor when returning to the Companion). */
  onMode: (mode: UiMode) => void;
  sketchPad?: SketchPadOverlay;
}

export interface Companion {
  el: HTMLElement;
  toggle: HTMLElement;
  setUiMode: (mode: UiMode, persist?: boolean) => void;
  getUiMode: () => UiMode;
  ticker: (ev: TickerEvent) => void;
  setDetail: (detail: number) => void;
  setEnvironmentMode: (mode: CompanionEnvironmentMode, post?: boolean) => void;
  getEnvironmentMode: () => CompanionEnvironmentMode;
  setComputeMode: (mode: ComputeMode, persist?: boolean, post?: boolean) => void;
  getComputeMode: () => ComputeMode;
  setWildcardCounterPitch: (on: boolean, post?: boolean) => void;
  getWildcardCounterPitch: () => boolean;
  directPrompt: (prompt?: string) => void;
  applyDirectorState: (raw: Record<string, unknown>) => void;
  /** Startup snapshot from `GET /api/director-state`: keeps a pass / cartridge the user already picked and publishes it. */
  hydrateDirectorState: (raw: Record<string, unknown>) => void;
  tunedPrompt: () => string;
  getWorkflowState: () => WorkflowStageState;
}

export function mountCompanion(host: CompanionHost): Companion {
  const { monitor, sketchPad } = host;
  let storedCompute: string | null = null;
  try {
    storedCompute = localStorage.getItem(COMPUTE_MODE_KEY);
  } catch {
    // storage blocked: default mode
  }

  const gpuCaps = probeHardwareGpu();
  let computeMode: ComputeMode = parseStoredComputeMode(storedCompute);
  let wildcardCounterPitch = false;

  const betaTag = h('span', { class: 'wb-beta-tag', 'data-beta-tag': '', text: 'BETA', hidden: true });
  const toggleBtn = h('button', { type: 'button', class: 'wb-toggle', 'data-beta-workbench-toggle': '' });
  const toggle = h('span', { class: 'wb-toggle-wrap' }, toggleBtn, betaTag);

  const tickerText = h('span', { class: 'cmp-ticker-text', 'data-companion-ai-ticker-text': '', text: 'Idle · waiting for the next MCP step' });
  const tickerBadge = h('span', { class: 'cmp-badge', 'data-companion-ai-badge': '', text: '0 AI Pixels' });
  const ticker = h('div', { class: 'cmp-ticker', 'data-companion-ai-ticker': '', 'aria-live': 'polite' }, h('span', { class: 'cmp-dot' }), tickerText, tickerBadge);

  const envBtns = new Map<CompanionEnvironmentMode, HTMLButtonElement>();
  const envBar = h('div', { class: 'cmp-seg', 'data-companion-env-toggle': '', role: 'group', 'aria-label': 'Environment Mode' });
  for (const m of COMPANION_ENVIRONMENT_MODES) {
    const btn = h('button', {
      type: 'button',
      'data-env-mode': m,
      'aria-pressed': String(m === monitor.environmentMode),
      class: m === monitor.environmentMode ? 'on' : '',
      text: ENVIRONMENT_LABELS[m],
      onclick: () => setEnvironmentMode(m, true),
    });
    envBtns.set(m, btn);
    envBar.append(btn);
  }

  const computeToggleBtn = h('button', {
    type: 'button',
    class: 'cmp-pill',
    'data-compute-mode-toggle': '',
    title: 'Toggle between 60fps GPU Fast preview and bit-exact CPU SHA-256 proof rendering',
  });
  const computeStatusPill = h('span', { class: 'cmp-fallback-pill', 'data-compute-fallback-pill': '' });

  const wildcardBtn = h('button', {
    type: 'button',
    class: 'cmp-pill',
    'data-companion-wildcard-toggle': '',
    'aria-pressed': 'false',
    title: 'Touchpoint #1: ask sakugra_direct for a parallel B10-arches-style creative counter-pitch alongside the primary look',
    text: 'Wildcard A/B',
  });

  const passIdx = (p: GlassBoxPassId): number => GLASSBOX_PASSES.indexOf(p) + 1;
  const passScrub = h('input', { type: 'range', min: '1', max: '4', step: '1', value: String(passIdx(monitor.activePass)), 'data-companion-pass-scrub': '', 'aria-label': 'Exploded Pass' });
  const passLabel = h('span', { class: 'cmp-val', 'data-companion-pass-label': '', text: GLASSBOX_PASS_LABELS[monitor.activePass] });
  passScrub.addEventListener('input', () => monitor.pickPassPeel(GLASSBOX_PASSES[Number(passScrub.value) - 1]));
  monitor.onPassChange = (p) => {
    passScrub.value = String(passIdx(p));
    passLabel.textContent = GLASSBOX_PASS_LABELS[p];
  };
  const proofBtn = h('button', { type: 'button', 'data-companion-export-proof': '', title: 'Download the frame on screen and copy its Zero-AI receipt', text: 'Export Proof', onclick: () => monitor.exportProof() });

  const detailIn = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(DETAIL_DEFAULT), 'data-detail-slider': '', 'aria-label': 'Detail' });
  const detailLabel = h('span', { class: 'cmp-val', 'data-detail-label': '', text: detailStopLabel(DETAIL_DEFAULT) });
  const promptIn = h('input', { type: 'text', maxlength: '200', placeholder: 'Steer the AI: e.g. calmer sky, lantern glow on the hero...', 'data-companion-prompt': '' });

  const postDirectorState = (): void => {
    const token = host.token();
    if (!token) return;
    const body = {
      detail: monitor.detail,
      detailUpdatedBy: 'user',
      cartridgeId: monitor.cartridge,
      activePass: monitor.activePass,
      environmentMode: monitor.environmentMode,
      computeMode,
      wildcardCounterPitch,
      canvasLocked: host.canvasLocked(),
      userPromptNote: promptIn.value.trim(),
    };
    // fire-and-forget: an older / offline server answers 404 and controls keep working locally
    void fetch('/api/director-state', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': token },
      body: JSON.stringify(body),
    }).catch(() => {});
  };

  const syncEnvButtons = (m: CompanionEnvironmentMode): void => {
    for (const [id, btn] of envBtns) {
      const on = id === m;
      btn.classList.toggle('on', on);
      btn.setAttribute('aria-pressed', String(on));
    }
  };
  monitor.onEnvironmentChange = (m) => syncEnvButtons(m);

  const setEnvironmentMode = (m: CompanionEnvironmentMode, post = false): void => {
    if (!(COMPANION_ENVIRONMENT_MODES as readonly string[]).includes(m)) return;
    monitor.setEnvironmentMode(m);
    syncEnvButtons(m);
    if (post) postDirectorState();
  };

  let syncingComputeEvent = false;
  const paintComputeUi = (): EffectiveComputeMode => {
    const res = resolveEffectiveComputeMode(computeMode, gpuCaps);
    const isGpu = computeMode !== 'cpu_exact';
    computeToggleBtn.textContent = isGpu ? 'GPU Fast' : 'CPU Bit-Exact';
    computeToggleBtn.dataset.computeMode = computeMode;
    computeToggleBtn.dataset.effectiveComputeMode = res.mode;
    computeToggleBtn.setAttribute('aria-pressed', String(res.mode === 'gpu_fast'));
    computeToggleBtn.classList.toggle('on', res.mode === 'gpu_fast');
    const fallback = isGpu && res.mode === 'cpu_exact';
    computeStatusPill.hidden = !fallback;
    computeStatusPill.textContent = fallback ? 'GPU fallback -> CPU Bit-Exact' : '';
    return res.mode;
  };

  const setComputeMode = (next: ComputeMode, persist = true, post = false): void => {
    if (!(COMPUTE_MODES as readonly string[]).includes(next)) return;
    computeMode = next;
    paintComputeUi();
    if (persist) {
      try {
        localStorage.setItem(COMPUTE_MODE_KEY, next);
      } catch {
        // storage blocked
      }
    }
    if (!syncingComputeEvent && typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(new CustomEvent(COMPUTE_MODE_EVENT, { detail: { mode: next, source: 'companion' } }));
    }
    if (post) postDirectorState();
  };

  computeToggleBtn.addEventListener('click', () => {
    setComputeMode(computeMode === 'cpu_exact' ? 'gpu_fast' : 'cpu_exact', true, true);
  });
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener(COMPUTE_MODE_EVENT, (ev: Event) => {
      const d = (ev as CustomEvent<{ mode?: ComputeMode; source?: string }>).detail;
      if (!d || d.source === 'companion' || !d.mode) return;
      syncingComputeEvent = true;
      try {
        setComputeMode(d.mode, false, true);
      } finally {
        syncingComputeEvent = false;
      }
    });
  }
  paintComputeUi();

  const syncWildcardUi = (on: boolean): void => {
    wildcardCounterPitch = Boolean(on);
    wildcardBtn.classList.toggle('on', wildcardCounterPitch);
    wildcardBtn.setAttribute('aria-pressed', String(wildcardCounterPitch));
  };
  const setWildcardCounterPitch = (on: boolean, post = false): void => {
    syncWildcardUi(on);
    if (monitor.wildcardActive !== wildcardCounterPitch) monitor.setWildcardMode(wildcardCounterPitch);
    if (post) postDirectorState();
  };
  wildcardBtn.addEventListener('click', () => setWildcardCounterPitch(!wildcardCounterPitch, true));

  const syncDetailUi = (d: number): void => {
    detailIn.value = String(d);
    detailLabel.textContent = detailStopLabel(d);
  };
  monitor.onDetailChange = (d) => syncDetailUi(d);

  const setDetail = (d: number): void => {
    monitor.setDetail(d);
    syncDetailUi(monitor.detail);
  };
  detailIn.addEventListener('input', () => setDetail(Number(detailIn.value)));
  detailIn.addEventListener('change', postDirectorState);
  promptIn.addEventListener('change', postDirectorState);
  // Publish pass / cartridge picks: otherwise the next director_state broadcast (or the startup hydration, for a
  // pick made before the session connects) carries the stale server value and reverts it.
  const localPicks = new Set<'pass' | 'cartridge'>();
  monitor.onUserPick = (what) => {
    localPicks.add(what);
    postDirectorState();
  };

  let lastSeenLlmStepAt = '';
  const updateTicker = (ev: TickerEvent): void => {
    tickerText.textContent = tickerLine(ev);
    const sha = ev.sha256 ?? monitor.lastSha;
    tickerBadge.textContent = `${ev.ai_generated_pixels ?? 0} AI Pixels${sha ? ` · SHA-256 ${sha.slice(0, 12)}…` : ''}`;
    ticker.classList.add('live');
  };

  monitor.onLiveDirect = (decision) => {
    syncDetailUi(decision.detail);
    syncEnvButtons(decision.environmentMode);
    syncWildcardUi(decision.wildcardEnabled);
    updateTicker({
      tool: 'sakugra_direct',
      cartridgeId: decision.cartridgeShortCode,
      label: decision.summary,
      whyWeTrimmedThis: decision.whyWeTrimmedThis,
      sha256: monitor.lastSha,
      ai_generated_pixels: 0,
    });
    const token = host.token();
    if (!token) return;
    const stepSummary = decision.summary.slice(0, 1000);
    const stepTrim = decision.whyWeTrimmedThis.slice(0, 1000);
    void fetch('/api/direct', {
      method: 'POST',
      cache: 'no-store',
      headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': token },
      body: JSON.stringify({
        prompt: decision.prompt,
        cartridgeId: decision.cartridgeId,
        detail: decision.detail,
        environmentMode: decision.environmentMode,
        computeMode,
        wildcardCounterPitch: decision.wildcardEnabled,
        sha256: monitor.lastSha,
        summary: stepSummary,
        whyWeTrimmedThis: stepTrim,
      }),
    })
      .then((r) => {
        if (!r.ok) postDirectorState();
        else return r.json().then((d: { state?: { lastLlmStep?: { at?: string } } }) => {
          if (d?.state?.lastLlmStep?.at) lastSeenLlmStepAt = d.state.lastLlmStep.at;
        });
      })
      .catch(() => postDirectorState());
  };

  const directPrompt = (overridePrompt?: string): void => {
    const raw = (overridePrompt ?? promptIn.value).trim();
    if (overridePrompt !== undefined) promptIn.value = raw;
    monitor.directFromPrompt(raw || 'polish dramatic lighting and crisp ink silhouette', { source: 'companion' });
  };
  promptIn.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      directPrompt();
    }
  });

  // fire-and-forget like director-state: a server without these routes leaves the rail working locally
  const post = (url: string, body: unknown): void => {
    const token = host.token();
    if (!token) return;
    void fetch(url, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', 'X-Sakugra-Token': token }, body: JSON.stringify(body) }).catch(() => {});
  };

  let flow: WorkflowStageState = createInitialWorkflowState('still_poster');
  const parked = new Map<SakugraWorkflowKind, WorkflowStageState>();
  let takeA: string | null = null;
  let lastSketchJson = '';
  // separate from postDirectorState: today's server rejects the whole body on an unknown field
  const postStageState = (): void => post('/api/director-state', { workflowState: flow, grit: flow.grit });

  const wfBtns = new Map<SakugraWorkflowKind, HTMLButtonElement>();
  const wfBar = h('div', { class: 'cmp-wf', role: 'group', 'aria-label': 'Workflow' });
  for (const kind of SAKUGRA_WORKFLOW_KINDS) {
    const b = h('button', { type: 'button', 'data-workflow': kind, text: WORKFLOW_LABELS[kind], onclick: () => pickWorkflow(kind) });
    wfBtns.set(kind, b);
    wfBar.append(b);
  }
  const stageList = h('ol', { class: 'cmp-stages', 'data-stage-list': '', 'aria-label': 'Approval stages' });
  const takeBtns = (['A', 'B'] as const).map((id) => h('button', { type: 'button', 'data-take': id, text: `Take ${id}`, onclick: () => pickTake(id) }));
  const splitBtn = h('button', { type: 'button', 'data-take-split': '', 'aria-pressed': 'false', title: 'Split wipe between Take A and Take B', text: 'Split Wipe' });
  const gritIn = h('input', { type: 'range', min: '0', max: '100', step: '1', value: String(GRIT_DEFAULT), 'data-grit-slider': '', 'aria-label': 'Grit' });
  const gritLabel = h('span', { class: 'cmp-val', 'data-grit-label': '', text: String(GRIT_DEFAULT) });
  const drawBtn = h('button', { type: 'button', 'data-draw-over': '', 'aria-pressed': 'false', text: 'Draw Over', hidden: !sketchPad });
  const lockBtn = h('button', { type: 'button', class: 'cmp-lock', 'data-lock-stage': '' });
  const rail = h(
    'div',
    { class: 'cmp-rail', 'data-stage-rail': '' },
    wfBar,
    stageList,
    h('div', { class: 'cmp-approve' }, h('div', { class: 'cmp-takes' }, ...takeBtns, splitBtn), h('label', { class: 'cmp-grit' }, h('span', { class: 'cmp-key', text: 'Grit' }), gritIn, gritLabel), drawBtn, lockBtn),
  );

  const paintRail = (): void => {
    for (const [kind, b] of wfBtns) {
      b.classList.toggle('on', kind === flow.workflow);
      b.setAttribute('aria-pressed', String(kind === flow.workflow));
    }
    const active = activeStageId(flow);
    clear(stageList);
    flow.stages.forEach((id, i) => {
      const locked = flow.lockedStages.includes(id);
      const current = id === active && !locked;
      stageList.append(
        h('li', { class: locked ? 'locked' : current ? 'active' : '', 'data-stage': id, 'data-stage-state': locked ? 'locked' : current ? 'active' : 'todo', 'aria-current': current ? 'step' : undefined, text: `${locked ? '✓' : i + 1} ${STAGE_GATE_LABELS[id]}` }),
      );
    });
    takeBtns.forEach((b, i) => {
      const id = i ? 'B' : 'A';
      const on = flow.selectedCandidate === id;
      b.classList.toggle('on', on);
      b.setAttribute('aria-pressed', String(on));
      b.title = flow.candidates.find((c) => c.id === id)?.summary ?? `Take ${id}`;
    });
    gritIn.value = String(flow.grit);
    gritLabel.textContent = String(flow.grit);
    const done = flow.status === 'locked';
    lockBtn.disabled = done;
    lockBtn.textContent = done ? 'All Stages Locked' : 'Lock Stage & Continue';
  };

  const takeCartridge = (id: 'A' | 'B'): string => {
    const candidate = flow.candidates.find((c) => c.id === id)?.cartridgeId;
    if (candidate && STYLE_CARTRIDGES.some((c) => c.id === candidate)) return candidate;
    // no server candidates: A is the look on screen when first compared, B its wildcard counter-pitch
    takeA ??= monitor.cartridge;
    return id === 'A' ? takeA : resolveWildcardPair(monitor.lastSteerPrompt || monitor.scene.label, takeA).takeBId;
  };

  const pickTake = (id: 'A' | 'B'): void => {
    const cartridge = takeCartridge(id);
    flow = { ...flow, selectedCandidate: id };
    if (monitor.wildcardActive) monitor.setWildcardMode(false);
    if (cartridge !== monitor.cartridge) monitor.setCartridge(cartridge);
    paintRail();
    postDirectorState();
    postStageState();
  };

  splitBtn.addEventListener('click', () => {
    const on = !monitor.wildcardActive;
    if (on) {
      const a = takeCartridge('A');
      if (a !== monitor.cartridge) monitor.setCartridge(a);
    }
    monitor.setWildcardMode(on, on ? takeCartridge('B') : undefined);
    postDirectorState();
  });

  const setGrit = (v: number): void => {
    flow = { ...flow, grit: clampPercent(v, GRIT_DEFAULT) };
    monitor.setGrit(flow.grit);
    paintRail();
  };
  gritIn.addEventListener('input', () => setGrit(Number(gritIn.value)));
  gritIn.addEventListener('change', postStageState);

  const pickWorkflow = (kind: SakugraWorkflowKind): void => {
    if (kind === flow.workflow) return;
    parked.set(flow.workflow, flow);
    flow = { ...(parked.get(kind) ?? createInitialWorkflowState(kind, { craftAssist: flow.craftAssist })), grit: flow.grit };
    takeA = null;
    paintRail();
    postStageState();
  };

  lockBtn.addEventListener('click', () => {
    if (flow.status === 'locked') return;
    const stage = activeStageId(flow);
    flow = approveWorkflowStage(flow, { pick: flow.selectedCandidate });
    takeA = null;
    paintRail();
    post('/api/stage/approve', { workflow: flow.workflow, stage, pick: flow.selectedCandidate, grit: flow.grit });
    postStageState();
  });

  if (sketchPad) {
    sketchPad.onOpenChange = (open) => {
      drawBtn.classList.toggle('on', open);
      drawBtn.setAttribute('aria-pressed', String(open));
    };
    sketchPad.onApplySketch = (doc: SketchDocument): void => {
      lastSketchJson = JSON.stringify(doc);
      monitor.applySketchDocument(doc);
      post('/api/sketch', { sketchDoc: doc });
    };
    drawBtn.addEventListener('click', () => {
      if (!sketchPad.open) monitor.play(false);
      sketchPad.setOpen(!sketchPad.open);
    });
  }

  const applyStageState = (raw: Record<string, unknown>): void => {
    const next = validateWorkflowStageState(raw.workflowState);
    if (next) {
      if (next.workflow !== flow.workflow) parked.set(flow.workflow, flow);
      flow = next;
      takeA = null;
    }
    const grit = typeof raw.grit === 'number' ? raw.grit : next?.grit;
    if (grit !== undefined) setGrit(grit);
    const doc = validateSketchDocument(raw.sketchDoc);
    if (!doc) return;
    const json = JSON.stringify(doc);
    // never replace strokes the user is still working on
    if (json === lastSketchJson || sketchPad?.isDrawing || sketchPad?.dirty) return;
    lastSketchJson = json;
    sketchPad?.load(doc);
    monitor.applySketchDocument(doc);
  };

  const applyDirectorState = (raw: Record<string, unknown>): void => {
    if (!raw || typeof raw !== 'object') return;
    const locked = host.canvasLocked();
    if (!locked) {
      if (typeof raw.detail === 'number' && Number.isFinite(raw.detail) && raw.detail !== monitor.detail) {
        setDetail(raw.detail);
      }
      if (typeof raw.environmentMode === 'string' && (COMPANION_ENVIRONMENT_MODES as readonly string[]).includes(raw.environmentMode) && raw.environmentMode !== monitor.environmentMode) {
        setEnvironmentMode(raw.environmentMode as CompanionEnvironmentMode, false);
      }
      if (typeof raw.computeMode === 'string' && (COMPUTE_MODES as readonly string[]).includes(raw.computeMode) && raw.computeMode !== computeMode) {
        setComputeMode(raw.computeMode as ComputeMode, false, false);
      }
      if (typeof raw.wildcardCounterPitch === 'boolean' && raw.wildcardCounterPitch !== wildcardCounterPitch) {
        setWildcardCounterPitch(raw.wildcardCounterPitch, false);
      }
      if (typeof raw.cartridgeId === 'string' && STYLE_CARTRIDGES.some((c) => c.id === raw.cartridgeId) && raw.cartridgeId !== monitor.cartridge) {
        monitor.setCartridge(raw.cartridgeId);
      }
      if (typeof raw.activePass === 'string' && (GLASSBOX_PASSES as readonly string[]).includes(raw.activePass) && raw.activePass !== monitor.activePass) {
        monitor.setPassPeel(raw.activePass as GlassBoxPassId);
      }
      applyStageState(raw);
    }
    if (typeof raw.userPromptNote === 'string' && document.activeElement !== promptIn && raw.userPromptNote !== promptIn.value) {
      promptIn.value = raw.userPromptNote;
    }
    const step = raw.lastLlmStep as { tool?: string; summary?: string; whyWeTrimmedThis?: string; at?: string } | null | undefined;
    if (step && typeof step === 'object' && typeof step.tool === 'string' && step.at && step.at !== lastSeenLlmStepAt) {
      lastSeenLlmStepAt = step.at;
      const spec = typeof raw.cartridgeId === 'string' ? STYLE_CARTRIDGES.find((c) => c.id === raw.cartridgeId) : undefined;
      updateTicker({
        tool: step.tool,
        cartridgeId: spec?.shortCode ?? (typeof raw.cartridgeId === 'string' ? raw.cartridgeId : undefined),
        label: step.summary,
        whyWeTrimmedThis: step.whyWeTrimmedThis,
        sha256: monitor.lastSha,
        ai_generated_pixels: 0,
      });
      if (!locked) {
        const targetPass: GlassBoxPassId =
          typeof raw.activePass === 'string' && (GLASSBOX_PASSES as readonly string[]).includes(raw.activePass)
            ? (raw.activePass as GlassBoxPassId)
            : 'cartridge_print';
        monitor.runProgressivePeel(step.summary ?? step.tool, ['cartridge'], targetPass);
        monitor.log('studio_command', `${step.tool} · ${step.summary ?? ''}`, 'monitor', {
          sha: monitor.lastSha,
          cartridge: typeof raw.cartridgeId === 'string' ? raw.cartridgeId : undefined,
        });
      }
    }
  };

  const tunedPrompt = (): string =>
    tunedLlmPrompt({
      cartridgeId: monitor.cartridge,
      detail: monitor.detail,
      activePass: monitor.activePass,
      note: promptIn.value,
      environmentMode: monitor.environmentMode,
      computeMode,
      effectiveComputeMode: resolveEffectiveComputeMode(computeMode, gpuCaps).mode,
      wildcardCounterPitch,
    });
  const directBtn = h('button', {
    type: 'button',
    class: 'primary',
    'data-companion-direct': '',
    title: 'Direct and restyle the live 3D scene immediately (Enter)',
    text: '✦ Direct',
    onclick: () => directPrompt(),
  });
  const copyBtn = h('button', {
    type: 'button',
    'data-companion-copy-prompt': '',
    title: 'Copy tuned prompt for your AI assistant',
    text: 'Copy Tuned LLM Prompt',
    onclick: () => monitor.copy(tunedPrompt()),
  });

  const el = h(
    'section',
    { class: 'companion', 'data-companion': '' },
    rail,
    ticker,
    h('div', { class: 'cmp-row cmp-modes' }, envBar, computeToggleBtn, computeStatusPill, wildcardBtn),
    h('div', { class: 'cmp-row' }, h('span', { class: 'cmp-key', text: 'Pass' }), passScrub, passLabel, proofBtn),
    h('div', { class: 'cmp-row' }, h('span', { class: 'cmp-key', text: 'Detail' }), detailIn, detailLabel),
    h('div', { class: 'cmp-row' }, promptIn, directBtn, copyBtn),
  );

  monitor.onWildcardChange = (on) => {
    syncWildcardUi(on);
    splitBtn.classList.toggle('on', on);
    splitBtn.setAttribute('aria-pressed', String(on));
  };
  paintRail();

  let explicitCompanion = new URLSearchParams(location.search).get('companion') === '1';
  let mode: UiMode = initialUiMode(location.search, null);
  const setUiMode = (next: UiMode, persist = false): void => {
    mode = next;
    if (persist) explicitCompanion = next === 'companion';
    document.body.dataset.uiMode = next;
    if (next === 'workbench') sketchPad?.setOpen(false);
    if (explicitCompanion && next === 'companion') document.body.dataset.desktopCompanion = '1';
    else delete document.body.dataset.desktopCompanion;
    toggleBtn.textContent = next === 'companion' ? 'Advanced Workbench (Beta)' : 'Companion View';
    toggleBtn.setAttribute('aria-pressed', String(next === 'workbench'));
    betaTag.hidden = next !== 'workbench';
    if (persist) {
      try {
        localStorage.setItem(BETA_WORKBENCH_KEY, next === 'workbench' ? '1' : '0');
      } catch {
        // storage blocked: mode still switches for this session
      }
    }
    host.onMode(next);
  };
  toggleBtn.addEventListener('click', () => setUiMode(mode === 'companion' ? 'workbench' : 'companion', true));

  return {
    el,
    toggle,
    setUiMode,
    getUiMode: () => mode,
    ticker: updateTicker,
    setDetail,
    setEnvironmentMode,
    getEnvironmentMode: () => monitor.environmentMode,
    setComputeMode,
    getComputeMode: () => computeMode,
    setWildcardCounterPitch,
    getWildcardCounterPitch: () => wildcardCounterPitch,
    directPrompt,
    applyDirectorState,
    hydrateDirectorState: (raw) => {
      if (!localPicks.size) return applyDirectorState(raw);
      applyDirectorState({
        ...raw,
        ...(localPicks.has('pass') ? { activePass: monitor.activePass } : {}),
        ...(localPicks.has('cartridge') ? { cartridgeId: monitor.cartridge } : {}),
      });
      postDirectorState();
    },
    tunedPrompt,
    getWorkflowState: () => flow,
  };
}
