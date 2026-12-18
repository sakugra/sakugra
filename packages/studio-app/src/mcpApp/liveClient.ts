/**
 * Official SEP-1865 MCP App client for Sakugra Atelier (`ui://sakugra/atelier.html`).
 *
 * Uses `@modelcontextprotocol/ext-apps` (`App`, `applyDocumentTheme`, `applyHostStyleVariables`)
 * for host handshake, partial tool argument streaming (`ontoolinputpartial`), real-time per-thread
 * long-polling (`sakugra_app_watch`), on-demand full-res media loading (`sakugra_app_media`),
 * A/B wipe, AOV pass peeling, `<video>` / Gate 9 `<audio>`, stylus draw-over, and bi-directional
 * `updateModelContext` sync so you can watch the LLM use Sakugra live inside every chat thread.
 */
import { App, applyDocumentTheme, applyHostStyleVariables } from '@modelcontextprotocol/ext-apps';

interface CartInfo {
  id: string;
  title: string;
  shortCode: string;
  tier: string;
  group: string;
  ramp: string[];
  accent: string;
}

interface MediaMeta {
  mediaId: string;
  mimeType: string;
  label: string;
  passName?: string;
  width?: number;
  height?: number;
  sha256: string;
  bytesLength: number;
}

interface LiveEvent {
  seq: number;
  ts: string;
  sessionId: string;
  type: string;
  tool: string;
  phase?: string;
  message: string;
  progressPct?: number;
  mediaId?: string;
  mediaKind?: string;
  passName?: string;
}

const $ = <T extends HTMLElement = HTMLElement>(id: string): T | null => document.getElementById(id) as T | null;
const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] ?? c));
const setRows = (id: string, pairs: [string, unknown][]): void => {
  const el = $(id);
  if (!el) return;
  el.innerHTML = pairs.map(([k, v]) => `<div class="r"><span>${esc(k)}</span><b>${esc(v)}</b></div>`).join('');
};
const setStatus = (msg: string): void => {
  const el = $('sk-status-text');
  if (el) el.textContent = msg;
};

const carts: CartInfo[] = (() => {
  try {
    return JSON.parse($('sk-carts')?.textContent || '[]') as CartInfo[];
  } catch {
    return [];
  }
})();

const app = new App({ name: 'Sakugra Atelier', version: '3.0.0' }, {});

// ---- Per-thread session isolation state ----
let lockedSessionId: string | null = null;
let currentSessionId = 'default';
let lastSeq = 0;
let watchRunning = false;
let connected = false;
let activePass = 'take_a';
let splitMode = false;
let wipePct = 50;
let activeWorkflow = 'still_poster';
let activeEnv = 'dry_rag';
let activeCartId = carts[0]?.id ?? 'dore_engraving';
let activePack = 'ALL';
let packsHydrated = false;
let previewMode = 'showcase';
let activeMode = 'hand';
let activeFeel = '12';
let activeFbCat = 'visual_polish';
let activeStars = 0;
let activeSoundCart = 'classic';
let lastScoreRef: string | null = null;
let lastRenderRef: string | null = null;
let lastPlan: Record<string, unknown> | null = null;
let lastReceiptJson = '';
let lastTicket: { markdown?: string; issueUrl?: string } | null = null;

const mediaCache = new Map<string, { mimeType: string; dataUrl: string; label: string; sha256: string; passName?: string }>();
const passMap = new Map<string, MediaMeta>();
const feedEvents: LiveEvent[] = [];

const PASS_LABELS: Record<string, string> = {
  take_a: 'Take A',
  take_b: 'Take B',
  final: 'Final',
  beauty: 'Beauty',
  base_tone: 'Base Tone',
  normal: 'Normal',
  depth: 'Depth',
  char_mask: 'Char Mask',
  fx_mask: 'FX Mask',
  sight_plate: 'Gate 9 Sight',
  video_mp4: 'Video MP4',
  audio_preview: 'Audio WAV',
};

function canCap(name: 'serverTools' | 'message' | 'updateModelContext' | 'openLinks'): boolean {
  try {
    const caps = app.getHostCapabilities() as Record<string, unknown> | undefined;
    return Boolean(caps && caps[name]);
  } catch {
    return false;
  }
}

async function syncContextToModel(note?: string): Promise<void> {
  if (!connected || !canCap('updateModelContext')) return;
  const text = `[Sakugra Live Preview · thread sessionId=${currentSessionId}${note ? ` · ${note}` : ''}] Pass sessionId="${currentSessionId}" on follow-up Sakugra tool calls in this thread.`;
  try {
    await app.updateModelContext({ content: [{ type: 'text', text }] });
  } catch {
    // Host surface (e.g. global view) may not allow model context updates.
  }
}

async function callTool(name: string, args: Record<string, unknown> = {}): Promise<{ ok: boolean; structured: Record<string, unknown>; content: unknown[]; isError?: boolean }> {
  if (!connected) return { ok: false, structured: {}, content: [], isError: true };
  try {
    const res = await app.callServerTool({ name, arguments: args });
    const structured = ((res as { structuredContent?: Record<string, unknown> }).structuredContent ?? {}) as Record<string, unknown>;
    const content = Array.isArray(res.content) ? res.content : [];
    return { ok: !res.isError, structured, content, isError: Boolean(res.isError) };
  } catch (err) {
    return { ok: false, structured: { error: err instanceof Error ? err.message : String(err) }, content: [], isError: true };
  }
}

function updateThreadHeader(sessions?: Array<{ sessionId: string; idea?: string }>): void {
  const lbl = $('lv-thread-id');
  if (lbl) lbl.textContent = `Thread: ${currentSessionId}${lockedSessionId ? ' (locked)' : ''}`;
  const sel = $<HTMLSelectElement>('lv-session-pick');
  if (sel && sessions && sessions.length > 0) {
    const opts = sessions.map((s) => `<option value="${esc(s.sessionId)}"${s.sessionId === currentSessionId ? ' selected' : ''}>${esc(s.sessionId)}${s.idea ? ` · ${esc(s.idea.slice(0, 28))}` : ''}</option>`).join('');
    sel.innerHTML = opts;
    sel.hidden = sessions.length <= 1;
  }
}

function setLiveBanner(state: 'idle' | 'composing' | 'working' | 'error', label: string, pct?: number, detail?: string): void {
  const pill = $('lv-live-pill');
  const wrap = $('lv-progress-wrap');
  const fill = $('lv-progress-fill');
  const plbl = $('lv-progress-label');
  const pbox = $('lv-partial-box');
  if (pill) {
    pill.dataset.state = state;
    pill.textContent = label;
  }
  if (wrap && fill && plbl) {
    const show = state === 'working' || state === 'composing';
    wrap.hidden = !show;
    if (show) {
      fill.style.width = `${Math.max(4, Math.min(100, pct ?? (state === 'composing' ? 18 : 45)))}%`;
      plbl.textContent = detail || label;
    }
  }
  if (pbox) {
    if (state === 'composing' && detail) {
      pbox.hidden = false;
      pbox.textContent = detail;
    } else if (state !== 'composing') {
      pbox.hidden = true;
    }
  }
}

function appendFeed(events: LiveEvent[]): void {
  if (!events.length) return;
  for (const e of events) {
    if (feedEvents.some((x) => x.seq === e.seq)) continue;
    feedEvents.push(e);
  }
  while (feedEvents.length > 60) feedEvents.shift();
  const host = $('lv-feed');
  if (!host) return;
  const rows = [...feedEvents].reverse().slice(0, 25).map((e) => {
    const t = e.ts ? e.ts.slice(11, 19) : '';
    const badge = e.type === 'tool_error' ? 'err' : e.type === 'tool_start' || e.type === 'tool_progress' ? 'run' : 'ok';
    return `<div class="lv-ev ${badge}"><span class="lv-ev-t">${esc(t)}</span><b>${esc(e.tool)}</b><span>${esc(e.message)}</span></div>`;
  });
  host.innerHTML = rows.join('');
}

function applyWipe(): void {
  const clip = $('lv-clip-b');
  const handle = $('lv-wipe-handle');
  if (clip) clip.style.clipPath = splitMode ? `inset(0 0 0 ${wipePct}%)` : 'inset(0 0 0 0)';
  if (handle) {
    handle.style.left = `${wipePct}%`;
    handle.setAttribute('aria-valuenow', String(Math.round(wipePct)));
  }
}

async function loadMedia(mediaId: string): Promise<{ mimeType: string; dataUrl: string; label: string; sha256: string; passName?: string } | null> {
  const cached = mediaCache.get(mediaId);
  if (cached) return cached;
  const r = await callTool('sakugra_app_media', { sessionId: currentSessionId, mediaId });
  if (!r.ok) return null;
  const m = r.structured.media as { mimeType?: string; dataBase64?: string; label?: string; sha256?: string; passName?: string } | undefined;
  if (!m?.dataBase64 || !m.mimeType) return null;
  const item = {
    mimeType: m.mimeType,
    dataUrl: `data:${m.mimeType};base64,${m.dataBase64}`,
    label: m.label || mediaId,
    sha256: m.sha256 || '',
    passName: m.passName,
  };
  mediaCache.set(mediaId, item);
  return item;
}

function renderPassBar(): void {
  const bar = $('lv-pass-bar');
  if (!bar) return;
  const entries = [...passMap.entries()];
  bar.hidden = entries.length === 0;
  bar.innerHTML = entries
    .map(([pass, meta]) => `<button type="button" class="chip sm" data-pass="${esc(pass)}" aria-pressed="${pass === activePass}">${esc(PASS_LABELS[pass] ?? pass)} (${Math.round(meta.bytesLength / 1024)} KB)</button>`)
    .join('');
}

async function displayPass(passName: string): Promise<void> {
  const meta = passMap.get(passName);
  if (!meta) return;
  activePass = passName;
  renderPassBar();
  const loaded = await loadMedia(meta.mediaId);
  if (!loaded) return;

  const empty = $('lv-empty');
  const imgA = $<HTMLImageElement>('lv-img-a');
  const clipB = $('lv-clip-b');
  const imgB = $<HTMLImageElement>('lv-img-b');
  const handle = $('lv-wipe-handle');
  const tagA = $('lv-tag-a');
  const tagB = $('lv-tag-b');
  const vid = $<HTMLVideoElement>('lv-video');
  const aud = $<HTMLAudioElement>('lv-audio');
  const audBar = $('lv-audio-bar');
  const proofBadge = $('lv-proof-badge');

  if (proofBadge && loaded.sha256) proofBadge.textContent = `0 AI pixels · ${loaded.sha256.slice(0, 10)}`;

  if (loaded.mimeType.startsWith('audio/')) {
    if (aud && audBar) {
      aud.src = loaded.dataUrl;
      aud.hidden = false;
      audBar.hidden = false;
    }
    return;
  }

  if (empty) empty.hidden = true;
  if (loaded.mimeType.startsWith('video/')) {
    if (imgA) imgA.hidden = true;
    if (clipB) clipB.hidden = true;
    if (handle) handle.hidden = true;
    if (tagA) tagA.hidden = true;
    if (tagB) tagB.hidden = true;
    if (vid) {
      vid.src = loaded.dataUrl;
      vid.hidden = false;
      vid.play().catch(() => {});
    }
    return;
  }

  if (vid) {
    vid.pause();
    vid.hidden = true;
  }

  const hasA = passMap.has('take_a');
  const hasB = passMap.has('take_b');
  const takeABtn = $<HTMLButtonElement>('lv-take-a');
  const takeBBtn = $<HTMLButtonElement>('lv-take-b');
  const splitBtn = $<HTMLButtonElement>('lv-split-btn');
  if (takeBBtn) takeBBtn.disabled = !hasB;
  if (splitBtn) splitBtn.disabled = !(hasA && hasB);

  if (splitMode && hasA && hasB && (passName === 'take_a' || passName === 'take_b')) {
    const [la, lb] = await Promise.all([loadMedia(passMap.get('take_a')!.mediaId), loadMedia(passMap.get('take_b')!.mediaId)]);
    if (la && lb && imgA && imgB && clipB && handle) {
      imgA.src = la.dataUrl;
      imgA.hidden = false;
      imgB.src = lb.dataUrl;
      clipB.hidden = false;
      handle.hidden = false;
      if (tagA) tagA.hidden = false;
      if (tagB) tagB.hidden = false;
      applyWipe();
    }
    return;
  }

  if (imgA) {
    imgA.src = loaded.dataUrl;
    imgA.alt = loaded.label;
    imgA.hidden = false;
  }
  if (clipB) clipB.hidden = true;
  if (handle) handle.hidden = true;
  if (tagA) {
    tagA.textContent = PASS_LABELS[passName] ?? passName;
    tagA.hidden = false;
  }
  if (tagB) tagB.hidden = true;
  if (takeABtn) takeABtn.setAttribute('aria-pressed', String(passName === 'take_a' && !splitMode));
  if (takeBBtn) takeBBtn.setAttribute('aria-pressed', String(passName === 'take_b' && !splitMode));
}

async function applySnapshot(snap: Record<string, unknown>, preferPass?: string): Promise<void> {
  if (!snap) return;
  const sid = typeof snap.sessionId === 'string' ? snap.sessionId : currentSessionId;
  if (!lockedSessionId && sid && sid !== 'default') {
    lockedSessionId = sid;
    currentSessionId = sid;
  }
  const sessions = Array.isArray(snap.activeSessions) ? (snap.activeSessions as Array<{ sessionId: string; idea?: string }>) : undefined;
  updateThreadHeader(sessions);

  if (typeof snap.idea === 'string' && snap.idea) {
    const inp = $<HTMLInputElement>('lv-idea');
    if (inp && document.activeElement !== inp) inp.value = snap.idea;
  }
  if (typeof snap.grit === 'number') {
    const el = $<HTMLInputElement>('lv-grit');
    if (el) el.value = String(Math.round(snap.grit));
    const v = $('lv-grit-val');
    if (v) v.textContent = String(Math.round(snap.grit));
  }
  if (typeof snap.detail === 'number') {
    const el = $<HTMLInputElement>('lv-detail');
    if (el) el.value = String(Math.round(snap.detail));
    const v = $('lv-detail-val');
    if (v) v.textContent = String(Math.round(snap.detail));
  }
  if (typeof snap.environmentMode === 'string') {
    activeEnv = snap.environmentMode;
    document.querySelectorAll('#lv-env [data-env]').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.env === activeEnv)));
  }

  const wf = snap.workflowState as { workflow?: string; stages?: string[]; activeIndex?: number; status?: string; candidates?: Array<{ id: string; cartridgeId: string; label?: string }> } | null;
  if (wf) {
    if (wf.workflow) {
      activeWorkflow = wf.workflow;
      document.querySelectorAll('#lv-wf [data-wf]').forEach((b) => b.setAttribute('aria-pressed', String((b as HTMLElement).dataset.wf === activeWorkflow)));
    }
    const stagesEl = $('lv-stages');
    if (stagesEl && Array.isArray(wf.stages)) {
      stagesEl.innerHTML = wf.stages
        .map((st, idx) => `<li class="${idx < (wf.activeIndex ?? 0) ? 'done' : idx === (wf.activeIndex ?? 0) ? 'cur' : ''}">${esc(st.replace(/_/g, ' '))}</li>`)
        .join('');
    }
    const approveBtn = $<HTMLButtonElement>('lv-approve');
    const exportBtn = $<HTMLButtonElement>('lv-export');
    if (approveBtn) approveBtn.disabled = false;
    if (exportBtn) exportBtn.disabled = false;
  }

  const job = snap.activeJob as { tool?: string; phase?: string; message?: string; progressPct?: number } | null;
  if (job?.tool) {
    setLiveBanner('working', `LLM WORKING · ${job.tool}`, job.progressPct ?? 45, job.message || job.phase);
  } else {
    setLiveBanner('idle', 'LIVE · READY');
  }

  const catalog = Array.isArray(snap.mediaCatalog) ? (snap.mediaCatalog as MediaMeta[]) : [];
  let newestPass: string | undefined = preferPass;
  let lastChangedPass: string | undefined;
  for (const m of catalog) {
    const p = m.passName || 'final';
    const prev = passMap.get(p);
    passMap.set(p, m);
    if (p !== 'audio_preview' && (!prev || prev.mediaId !== m.mediaId)) {
      lastChangedPass = p;
    }
  }
  if (!newestPass && lastChangedPass) newestPass = lastChangedPass;
  renderPassBar();

  // Auto-load audio preview if newly present
  if (passMap.has('audio_preview')) {
    const audMeta = passMap.get('audio_preview')!;
    if (!mediaCache.has(audMeta.mediaId)) void displayPass('audio_preview');
  }

  const targetPass = newestPass || (passMap.has(activePass) ? activePass : passMap.has('final') ? 'final' : passMap.has('video_mp4') ? 'video_mp4' : passMap.has('take_a') ? 'take_a' : passMap.keys().next().value);
  if (targetPass && targetPass !== 'audio_preview') {
    await displayPass(targetPass);
  }
}

async function watchLoop(): Promise<void> {
  if (watchRunning || !connected) return;
  watchRunning = true;
  while (watchRunning && connected) {
    const res = await callTool('sakugra_app_watch', { sessionId: currentSessionId, sinceSeq: lastSeq, waitMs: 3500 });
    if (!watchRunning) break;
    if (res.ok) {
      const s = res.structured;
      if (typeof s.latestSeq === 'number' && s.latestSeq > lastSeq) lastSeq = s.latestSeq;
      const evs = Array.isArray(s.events) ? (s.events as LiveEvent[]) : [];
      if (evs.length > 0) {
        appendFeed(evs);
    const latestMediaEv = [...evs].reverse().find((e) => e.passName && e.passName !== 'audio_preview');
    if (s.snapshot && typeof s.snapshot === 'object') {
      await applySnapshot(s.snapshot as Record<string, unknown>, latestMediaEv?.passName);
    }
        const lastEv = evs[evs.length - 1];
        if (lastEv.type === 'tool_error') setLiveBanner('error', `ERROR · ${lastEv.tool}`, 100, lastEv.message);
        else if (lastEv.type === 'tool_done') setStatus(`${lastEv.tool} complete · ${currentSessionId}`);
        else if (lastEv.type === 'tool_start' || lastEv.type === 'tool_progress') {
          setLiveBanner('working', `LLM WORKING · ${lastEv.tool}`, lastEv.progressPct ?? 35, lastEv.message);
          setStatus(lastEv.message);
        }
      } else if (s.snapshot && typeof s.snapshot === 'object' && passMap.size === 0) {
        await applySnapshot(s.snapshot as Record<string, unknown>);
      }
    } else {
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
}

function switchTab(tabId: string): void {
  document.querySelectorAll('nav.tabs [data-tab]').forEach((b) => b.setAttribute('aria-selected', String((b as HTMLElement).dataset.tab === tabId)));
  document.querySelectorAll('body > section[id^="tab-"]').forEach((sec) => sec.classList.toggle('on', sec.id === `tab-${tabId}`));
  if (tabId === 'packs' && !packsHydrated) {
    packsHydrated = true;
    void hydratePacksTab();
  }
}

// ---- Style Packs (lazy loaded only when user opens tab) ----
const thumbCache: Record<string, string> = {};
function renderCartGrid(): void {
  const grid = $('cart-grid');
  if (!grid) return;
  const list = activePack === 'ALL' ? carts : carts.filter((c) => c.group === activePack);
  const cnt = $('pack-count');
  if (cnt) cnt.textContent = `${list.length} cartridges`;
  grid.innerHTML = list
    .map((c) => {
      const th = thumbCache[c.id];
      const sw = c.ramp.slice(0, 4).map((hex) => `<i style="background:#${esc(hex)}"></i>`).join('');
      return `<button type="button" class="card-c" data-cid="${esc(c.id)}" aria-pressed="${c.id === activeCartId}">${th ? `<img src="data:image/png;base64,${th}" alt="">` : `<div class="sw">${sw}</div>`}<b>${esc(c.shortCode.slice(0, 3))}</b><span>${esc(c.title)}</span></button>`;
    })
    .join('');
}

async function previewCartridge(cartId: string): Promise<void> {
  activeCartId = cartId;
  const info = carts.find((c) => c.id === cartId) ?? carts[0];
  if (info) {
    const hc = $('hero-code'); if (hc) hc.textContent = info.shortCode;
    const ht = $('hero-title'); if (ht) ht.textContent = info.title;
    const hti = $('hero-tier'); if (hti) hti.textContent = 'GPLv3';
    const ms = $('m-style'); if (ms) ms.textContent = info.title;
  }
  renderCartGrid();
  if (!connected) return;
  const r = await callTool('sakugra_preview_cartridge', { cartridgeId: cartId, subject: previewMode });
  if (!r.ok) return;
  const imgBlock = (r.content as Array<{ type?: string; data?: string }>).find((b) => b.type === 'image' && b.data);
  const img = $<HTMLImageElement>('prev-img');
  if (img && imgBlock?.data) img.src = `data:image/png;base64,${imgBlock.data}`;
  const s = r.structured;
  const pt = $('prov-text');
  if (pt && typeof s.sha256 === 'string') pt.textContent = `0 AI pixels · ${s.sha256.slice(0, 12)}`;
  if (s.receipt) {
    lastReceiptJson = JSON.stringify(s.receipt, null, 2);
    const cp = $<HTMLButtonElement>('rc-copy');
    if (cp) cp.disabled = false;
    setRows('rc-rows', [['Cartridge', cartId], ['AI pixels', 0], ['SHA-256', String(s.sha256 ?? '').slice(0, 24)]]);
  }
}

async function hydratePacksTab(): Promise<void> {
  renderCartGrid();
  const r = await callTool('sakugra_app_pack_thumbs', {});
  if (r.ok && r.structured.thumbs && typeof r.structured.thumbs === 'object') {
    Object.assign(thumbCache, r.structured.thumbs as Record<string, string>);
    renderCartGrid();
  }
  await previewCartridge(activeCartId);
}

// ---- Stylus Draw-Over Pad ----
interface Stroke {
  layer: string;
  points: [number, number][];
}
const strokes: Stroke[] = [];
let padMode = 'form';
let padOpen = false;
let drawing = false;
let activeStroke: Stroke | null = null;

function redrawPad(): void {
  const ink = $<HTMLCanvasElement>('lv-ink');
  if (!ink) return;
  const ctx = ink.getContext('2d');
  if (!ctx) return;
  ctx.clearRect(0, 0, ink.width, ink.height);
  for (const st of strokes) {
    if (st.points.length < 2) continue;
    ctx.beginPath();
    ctx.lineWidth = st.layer === 'redline_fix' ? 3 : 2.5;
    ctx.strokeStyle = st.layer === 'redline_fix' ? '#D6361F' : st.layer === 'crease' ? '#1E3F73' : '#F7F3EA';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.moveTo(st.points[0][0] * ink.width, st.points[0][1] * ink.height);
    for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i][0] * ink.width, st.points[i][1] * ink.height);
    ctx.stroke();
  }
}

function wireDom(): void {
  renderCartGrid();
  updateThreadHeader();
  const firstCart = carts[0];
  if (firstCart) {
    const ms = $('m-style'); if (ms) ms.textContent = firstCart.title;
    const hc = $('hero-code'); if (hc) hc.textContent = firstCart.shortCode;
    const ht = $('hero-title'); if (ht) ht.textContent = firstCart.title;
  }

  document.querySelectorAll('nav.tabs [data-tab]').forEach((btn) =>
    btn.addEventListener('click', () => switchTab((btn as HTMLElement).dataset.tab || 'live')),
  );

  $('lv-new-thread')?.addEventListener('click', async () => {
    const fresh = `thread_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    lockedSessionId = fresh;
    currentSessionId = fresh;
    lastSeq = 0;
    passMap.clear();
    feedEvents.length = 0;
    renderPassBar();
    const feed = $('lv-feed'); if (feed) feed.innerHTML = '';
    const empty = $('lv-empty'); if (empty) empty.hidden = false;
    const imgA = $('lv-img-a'); if (imgA) imgA.hidden = true;
    updateThreadHeader();
    setStatus(`Isolated new thread ${fresh}`);
    await syncContextToModel('started fresh isolated thread');
  });

  $<HTMLSelectElement>('lv-session-pick')?.addEventListener('change', async (ev) => {
    const next = (ev.target as HTMLSelectElement).value;
    if (!next || next === currentSessionId) return;
    lockedSessionId = next;
    currentSessionId = next;
    lastSeq = 0;
    passMap.clear();
    feedEvents.length = 0;
    updateThreadHeader();
    const res = await callTool('sakugra_app_watch', { sessionId: currentSessionId, sinceSeq: 0, waitMs: 0 });
    if (res.ok && res.structured.snapshot) {
      if (Array.isArray(res.structured.events)) appendFeed(res.structured.events as LiveEvent[]);
      await applySnapshot(res.structured.snapshot as Record<string, unknown>);
    }
    await syncContextToModel('switched active thread preview');
  });

  $('lv-pass-bar')?.addEventListener('click', (ev) => {
    const btn = (ev.target as HTMLElement).closest<HTMLElement>('[data-pass]');
    if (!btn?.dataset.pass) return;
    splitMode = false;
    $('lv-split-btn')?.setAttribute('aria-pressed', 'false');
    void displayPass(btn.dataset.pass);
  });

  $('lv-take-a')?.addEventListener('click', () => { splitMode = false; $('lv-split-btn')?.setAttribute('aria-pressed', 'false'); void displayPass('take_a'); });
  $('lv-take-b')?.addEventListener('click', () => { splitMode = false; $('lv-split-btn')?.setAttribute('aria-pressed', 'false'); void displayPass('take_b'); });
  $('lv-split-btn')?.addEventListener('click', () => {
    splitMode = !splitMode;
    $('lv-split-btn')?.setAttribute('aria-pressed', String(splitMode));
    void displayPass('take_a');
  });

  const wipeHandle = $('lv-wipe-handle');
  const stage = $('lv-stage');
  if (wipeHandle && stage) {
    const move = (clientX: number): void => {
      const r = stage.getBoundingClientRect();
      wipePct = Math.max(2, Math.min(98, ((clientX - r.left) / Math.max(1, r.width)) * 100));
      applyWipe();
    };
    wipeHandle.addEventListener('pointerdown', (e) => {
      wipeHandle.setPointerCapture(e.pointerId);
      move(e.clientX);
    });
    wipeHandle.addEventListener('pointermove', (e) => { if (wipeHandle.hasPointerCapture(e.pointerId)) move(e.clientX); });
  }

  $('lv-draw-btn')?.addEventListener('click', () => {
    padOpen = !padOpen;
    $('lv-draw-btn')?.setAttribute('aria-pressed', String(padOpen));
    const layer = $('lv-pad-layer'); if (layer) layer.hidden = !padOpen;
    const bar = $('lv-pad-bar'); if (bar) bar.hidden = !padOpen;
    const ink = $<HTMLCanvasElement>('lv-ink');
    if (ink && padOpen && stage) {
      ink.width = Math.max(320, stage.clientWidth || 480);
      ink.height = Math.max(240, stage.clientHeight || 360);
      redrawPad();
    }
  });

  document.querySelectorAll('#lv-pad-modes [data-pad-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      padMode = (b as HTMLElement).dataset.padMode || 'form';
      document.querySelectorAll('#lv-pad-modes [data-pad-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );

  const inkCanvas = $<HTMLCanvasElement>('lv-ink');
  if (inkCanvas) {
    const pt = (e: PointerEvent): [number, number] => {
      const r = inkCanvas.getBoundingClientRect();
      return [Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))), Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height)))];
    };
    inkCanvas.addEventListener('pointerdown', (e) => {
      inkCanvas.setPointerCapture(e.pointerId);
      drawing = true;
      const layer = padMode === 'redline' ? 'redline_fix' : padMode === 'crease' ? 'crease' : 'silhouette';
      activeStroke = { layer, points: [pt(e)] };
      strokes.push(activeStroke);
      redrawPad();
    });
    inkCanvas.addEventListener('pointermove', (e) => {
      if (!drawing || !activeStroke) return;
      activeStroke.points.push(pt(e));
      redrawPad();
    });
    inkCanvas.addEventListener('pointerup', () => { drawing = false; activeStroke = null; });
  }
  $('lv-pad-undo')?.addEventListener('click', () => { strokes.pop(); redrawPad(); });
  $('lv-pad-clear')?.addEventListener('click', () => { strokes.length = 0; redrawPad(); });
  $('lv-pad-apply')?.addEventListener('click', async () => {
    const mode = padMode === 'redline' ? 'redline_fix' : 'silhouette_3d';
    const craftAssist = Number($<HTMLInputElement>('lv-assist')?.value ?? 60);
    setLiveBanner('working', 'APPLYING SKETCH', 35, 'Lifting strokes into 3D normals...');
    await callTool('sakugra_sketch', { sessionId: currentSessionId, mode, craftAssist, strokes: strokes.map((s) => ({ layer: s.layer, points: s.points })) });
    await syncContextToModel(`user drew ${strokes.length} ${mode} stroke(s)`);
  });

  document.querySelectorAll('#lv-wf [data-wf]').forEach((b) =>
    b.addEventListener('click', () => {
      activeWorkflow = (b as HTMLElement).dataset.wf || 'still_poster';
      document.querySelectorAll('#lv-wf [data-wf]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );

  document.querySelectorAll('#lv-env [data-env]').forEach((b) =>
    b.addEventListener('click', async () => {
      activeEnv = (b as HTMLElement).dataset.env || 'dry_rag';
      document.querySelectorAll('#lv-env [data-env]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
      await callTool('sakugra_adjust', { sessionId: currentSessionId, instruction: `switch environment to ${activeEnv.replace('_', ' ')}`, environmentMode: activeEnv });
      await syncContextToModel(`environment=${activeEnv}`);
    }),
  );

  $('lv-grit')?.addEventListener('input', (e) => { const v = $('lv-grit-val'); if (v) v.textContent = (e.target as HTMLInputElement).value; });
  $('lv-detail')?.addEventListener('input', (e) => { const v = $('lv-detail-val'); if (v) v.textContent = (e.target as HTMLInputElement).value; });
  $('lv-assist')?.addEventListener('input', (e) => { const v = $('lv-assist-val'); if (v) v.textContent = (e.target as HTMLInputElement).value; });

  $('lv-create-go')?.addEventListener('click', async () => {
    const idea = $<HTMLInputElement>('lv-idea')?.value.trim() || '';
    if (!idea) return;
    const grit = Number($<HTMLInputElement>('lv-grit')?.value ?? 50);
    const res = await callTool('sakugra_create', { idea, workflow: activeWorkflow, grit, sessionId: lockedSessionId ?? 'new' });
    if (res.ok && typeof res.structured.sessionId === 'string') {
      lockedSessionId = res.structured.sessionId;
      currentSessionId = res.structured.sessionId;
      updateThreadHeader();
      await syncContextToModel(`created "${idea.slice(0, 48)}"`);
    }
  });

  $('lv-steer-go')?.addEventListener('click', async () => {
    const instruction = $<HTMLInputElement>('lv-steer')?.value.trim() || '';
    if (!instruction) return;
    const grit = Number($<HTMLInputElement>('lv-grit')?.value ?? 50);
    const detail = Number($<HTMLInputElement>('lv-detail')?.value ?? 55);
    await callTool('sakugra_adjust', { sessionId: currentSessionId, instruction, grit, detail, environmentMode: activeEnv });
    await syncContextToModel(`steered: "${instruction.slice(0, 60)}"`);
  });

  $('lv-approve')?.addEventListener('click', async () => {
    const pick = activePass === 'take_b' ? 'B' : 'A';
    await callTool('sakugra_approve', { sessionId: currentSessionId, pick });
    await syncContextToModel(`approved Take ${pick}`);
  });

  $('lv-export')?.addEventListener('click', async () => {
    const res = await callTool('sakugra_export', { sessionId: currentSessionId, format: 'png' });
    const note = $('lv-note');
    if (note && res.ok) note.textContent = `Exported: ${String(res.structured.path ?? 'done')} (0 AI pixels)`;
    await syncContextToModel('exported PNG');
  });

  // ---- Style Packs events ----
  $('pack-filter')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-pack]');
    if (!b?.dataset.pack) return;
    activePack = b.dataset.pack;
    document.querySelectorAll('#pack-filter [data-pack]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const desc = $('pack-desc'); if (desc) desc.textContent = b.dataset.desc || '';
    renderCartGrid();
  });
  $('cart-grid')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cid]');
    if (b?.dataset.cid) void previewCartridge(b.dataset.cid);
  });
  $('seg-mode')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-mode]');
    if (!b?.dataset.mode) return;
    previewMode = b.dataset.mode;
    document.querySelectorAll('#seg-mode [data-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    void previewCartridge(activeCartId);
  });
  $('rc-copy')?.addEventListener('click', () => { if (lastReceiptJson) void navigator.clipboard?.writeText(lastReceiptJson).catch(() => {}); });
  $('use-style')?.addEventListener('click', async () => {
    if (canCap('message')) await app.sendMessage({ role: 'user', content: [{ type: 'text', text: `Use Style Cartridge ${activeCartId} in thread sessionId="${currentSessionId}".` }] });
  });
  $('bake-sheet')?.addEventListener('click', async () => {
    if (canCap('message')) await app.sendMessage({ role: 'user', content: [{ type: 'text', text: `Export an 8-direction sprite sheet in ${activeCartId} (sessionId="${currentSessionId}").` }] });
  });

  // ---- Mocap & Director & Sound & Feedback tabs ----
  document.querySelectorAll('#tab-mocap .opt').forEach((b) =>
    b.addEventListener('click', () => {
      activeMode = (b as HTMLElement).dataset.mode || 'hand';
      document.querySelectorAll('#tab-mocap .opt').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );
  $('seg-feel')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-feel]');
    if (!b?.dataset.feel) return;
    activeFeel = b.dataset.feel;
    document.querySelectorAll('#seg-feel [data-feel]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('coach-go')?.addEventListener('click', async () => {
    const activeOpt = document.querySelector<HTMLElement>('#tab-mocap .opt[aria-pressed="true"]');
    const r = await callTool('sakugra_direct_human_mocap', { mode: activeMode, cartridgeId: activeCartId, idea: activeOpt?.dataset.idea || 'hero take' });
    if (r.ok) setRows('coach-rows', [['Mode', activeMode], ['Feel', `${activeFeel}fps`], ['Script', String((r.content[0] as { text?: string } | undefined)?.text ?? 'Ready').slice(0, 180)]]);
  });
  $('brief-go')?.addEventListener('click', async () => {
    if (canCap('message')) await app.sendMessage({ role: 'user', content: [{ type: 'text', text: `Coach a ${activeMode} mocap take in ${activeCartId} at ${activeFeel}fps for thread sessionId="${currentSessionId}".` }] });
  });
  $('plan-go')?.addEventListener('click', async () => {
    const idea = $<HTMLTextAreaElement>('idea')?.value.trim() || '';
    if (!idea) return;
    const r = await callTool('sakugra_plan_idea', { idea });
    if (r.ok) {
      lastPlan = r.structured;
      const share = $<HTMLButtonElement>('plan-share'); if (share) share.disabled = false;
      setRows('plan-rows', [['Cartridge', String(r.structured.cartridgeId ?? '')], ['Camera', String((r.structured.camera as { mode?: string } | undefined)?.mode ?? '')]]);
    }
  });
  $('plan-share')?.addEventListener('click', async () => {
    if (lastPlan) await syncContextToModel(`planned ${JSON.stringify(lastPlan).slice(0, 240)}`);
  });
  $('pull-go')?.addEventListener('click', async () => {
    const lines = ($<HTMLTextAreaElement>('pull-needs')?.value || '').split('\n').map((l) => l.trim()).filter(Boolean);
    const specs = lines.map((l) => (l.startsWith('*') ? { need: l.slice(1).trim(), bespoke: true } : { need: l }));
    const r = await callTool('sakugra_asset_pull_sheet', { specs });
    const v = $('sound-verdict'); if (v) v.textContent = r.ok ? `Pull sheet: ${r.structured.ok ? 'PASS' : 'BLOCKED'} (${String(r.structured.stagingPct ?? 0)}% vault)` : 'Pull sheet failed';
  });
  $('vault-go')?.addEventListener('click', async () => {
    const r = await callTool('sakugra_verify_vault', {});
    const v = $('sound-verdict'); if (v) v.textContent = r.ok ? `Vault integrity: ${r.structured.ok ? 'PASS' : 'FAIL'} (${String(r.structured.count ?? 0)} assets)` : 'Vault check failed';
  });
  $('sight-go')?.addEventListener('click', async () => {
    const r = await callTool('sakugra_motion_audio_plate', {});
    const v = $('sound-verdict'); if (v) v.textContent = r.ok ? `Gate 9 Sight Plate: ${r.structured.pass ? 'PASS' : 'CHECK PLATE'}` : 'Gate 9 failed';
  });
  $('mu-carts')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-scart]');
    if (!b?.dataset.scart) return;
    activeSoundCart = b.dataset.scart;
    document.querySelectorAll('#mu-carts [data-scart]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('mu-compose')?.addEventListener('click', async () => {
    const arc = $<HTMLInputElement>('mu-arc')?.value.trim() || 'ink dries, breath held, bell breaks';
    const isTune = ['classic', 'somber', 'aggressive'].includes(activeSoundCart);
    const r = await callTool('sakugra_compose_score', {
      arc, durationFrames: 1200, seed: 2718, sessionId: currentSessionId,
      ...(isTune ? { mood: activeSoundCart } : { sonicCartridge: activeSoundCart, snapToPicture: true }),
    });
    if (r.ok && typeof r.structured.scoreRef === 'string') {
      lastScoreRef = r.structured.scoreRef;
      const rb = $<HTMLButtonElement>('mu-render'); if (rb) rb.disabled = false;
      setRows('mu-score-rows', [['Score', lastScoreRef], ['SHA-256', String(r.structured.scoreSha256 ?? '').slice(0, 16)]]);
    }
  });
  $('mu-render')?.addEventListener('click', async () => {
    if (!lastScoreRef) return;
    const r = await callTool('sakugra_render_audio', { scoreRef: lastScoreRef, sessionId: currentSessionId });
    if (r.ok) {
      lastRenderRef = String(r.structured.renderRef ?? '');
      const eb = $<HTMLButtonElement>('mu-explain-go'); if (eb) eb.disabled = false;
      const b64 = r.structured.previewAudioBase64;
      const au = $<HTMLAudioElement>('mu-audio');
      if (au && typeof b64 === 'string' && b64) { au.src = `data:audio/wav;base64,${b64}`; au.hidden = false; }
      const mv = $('mu-verdict'); if (mv) mv.textContent = `Gate 9: ${r.structured.gatePass ? 'PASS' : 'CHECK'} · ${String(r.structured.lufs ?? '')} LUFS`;
    }
  });
  $('mu-explain-go')?.addEventListener('click', async () => {
    if (!lastRenderRef) return;
    const frame = Number($<HTMLInputElement>('mu-frame')?.value ?? 0);
    const r = await callTool('sakugra_explain_sample', { renderRef: lastRenderRef, frame, sessionId: currentSessionId });
    if (r.ok) setRows('mu-explain-rows', [['Bar / Beat', `${String(r.structured.bar ?? '')} / ${String(r.structured.beat ?? '')}`], ['Section', String(r.structured.section ?? '')]]);
  });
  $('mu-frame')?.addEventListener('input', (e) => { const v = $('mu-frame-val'); if (v) v.textContent = (e.target as HTMLInputElement).value; });

  document.querySelectorAll('#tab-feedback [data-star]').forEach((b) =>
    b.addEventListener('click', () => {
      activeStars = Number((b as HTMLElement).dataset.star ?? 0);
      document.querySelectorAll('#tab-feedback [data-star]').forEach((x) => x.setAttribute('aria-pressed', String(Number((x as HTMLElement).dataset.star ?? 0) <= activeStars)));
    }),
  );
  $('fb-cats')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-cat]');
    if (!b?.dataset.cat) return;
    activeFbCat = b.dataset.cat;
    document.querySelectorAll('#fb-cats [data-cat]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
  });
  $('fb-send')?.addEventListener('click', async () => {
    const summary = ($<HTMLTextAreaElement>('fb-note')?.value.trim() || 'Feedback from Atelier').slice(0, 140);
    const r = await callTool('sakugra_submit_feedback', {
      category: activeFbCat, rating: activeStars || 5, summary, details: $<HTMLTextAreaElement>('fb-note')?.value.trim() || '',
      coDirectorTrainingOptIn: Boolean($<HTMLInputElement>('fb-train')?.checked),
    });
    const v = $('fb-verdict'); if (v) v.textContent = r.ok ? 'Saved locally (zero data sent).' : 'Could not save feedback.';
    if (r.ok && r.structured.ticket) {
      lastTicket = r.structured.ticket as { markdown?: string; issueUrl?: string };
      const after = $('fb-after'); if (after) after.hidden = false;
    }
  });
  $('fb-copy')?.addEventListener('click', () => { if (lastTicket?.markdown) void navigator.clipboard?.writeText(lastTicket.markdown).catch(() => {}); });
  $('fb-open')?.addEventListener('click', () => { if (lastTicket?.issueUrl && canCap('openLinks')) void app.openLink({ url: lastTicket.issueUrl }); });
}

function registerHostHandlers(): void {
  app.ontoolinputpartial = (params: { arguments?: Record<string, unknown> }) => {
    switchTab('live');
    const preview = params?.arguments ? JSON.stringify(params.arguments, null, 2).slice(0, 320) : 'Streaming parameters...';
    setLiveBanner('composing', 'LLM COMPOSING...', 20, preview);
    setStatus('LLM streaming tool input...');
  };

  app.ontoolinput = (params: { arguments?: Record<string, unknown> }) => {
    const a = params?.arguments ?? {};
    if (typeof a.sessionId === 'string' && a.sessionId && a.sessionId !== 'new') {
      if (!lockedSessionId) lockedSessionId = a.sessionId;
      if (lockedSessionId === a.sessionId) {
        currentSessionId = a.sessionId;
        updateThreadHeader();
      }
    }
    switchTab('live');
    setLiveBanner('working', 'LLM WORKING...', 25, typeof a.idea === 'string' ? a.idea.slice(0, 100) : typeof a.instruction === 'string' ? a.instruction.slice(0, 100) : 'Executing Sakugra tool...');
    setStatus('LLM tool running...');
  };

  app.ontoolresult = (result) => {
    const s = ((result?.structuredContent ?? {}) as Record<string, unknown>);
    const sid = typeof s.sessionId === 'string' && s.sessionId ? s.sessionId : null;
    if (sid) {
      if (!lockedSessionId) {
        lockedSessionId = sid;
        currentSessionId = sid;
        updateThreadHeader();
        void syncContextToModel('locked preview to thread');
      } else if (sid !== lockedSessionId) {
        // Strict per-thread isolation: ignore another thread's broadcast.
        return;
      }
    }
    setLiveBanner(result?.isError ? 'error' : 'idle', result?.isError ? 'TOOL ERROR' : 'LIVE · READY');
    void callTool('sakugra_app_watch', { sessionId: currentSessionId, sinceSeq: lastSeq, waitMs: 0 }).then((r) => {
      if (!r.ok) return;
      if (typeof r.structured.latestSeq === 'number' && r.structured.latestSeq > lastSeq) lastSeq = r.structured.latestSeq;
      if (Array.isArray(r.structured.events)) appendFeed(r.structured.events as LiveEvent[]);
      if (r.structured.snapshot && typeof r.structured.snapshot === 'object') {
        void applySnapshot(r.structured.snapshot as Record<string, unknown>);
      }
    });
  };

  app.ontoolcancelled = () => {
    setLiveBanner('idle', 'CANCELLED');
    setStatus('Tool call cancelled.');
  };

  app.onhostcontextchanged = (ctx) => {
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
  };
}

async function boot(): Promise<void> {
  wireDom();
  if (typeof window === 'undefined' || window.parent === window) {
    setStatus('Standalone preview ready');
    setLiveBanner('idle', 'PREVIEW READY');
    return;
  }
  registerHostHandlers();
  try {
    await app.connect();
    connected = true;
    const ctx = app.getHostContext();
    if (ctx?.theme) applyDocumentTheme(ctx.theme);
    if (ctx?.styles?.variables) applyHostStyleVariables(ctx.styles.variables);
    setStatus(`Connected · watching thread ${currentSessionId}`);
    setLiveBanner('idle', 'LIVE · READY');
    // Immediately hydrate current thread state and start live long-poll loop.
    const init = await callTool('sakugra_app_watch', { sessionId: currentSessionId, sinceSeq: 0, waitMs: 0 });
    if (init.ok) {
      if (typeof init.structured.latestSeq === 'number') lastSeq = init.structured.latestSeq;
      if (Array.isArray(init.structured.events)) appendFeed(init.structured.events as LiveEvent[]);
      if (init.structured.snapshot && typeof init.structured.snapshot === 'object') {
        await applySnapshot(init.structured.snapshot as Record<string, unknown>);
      }
    }
    void watchLoop();
  } catch (err) {
    setStatus(`Preview offline: ${err instanceof Error ? err.message : String(err)}`);
  }
}

void boot();
