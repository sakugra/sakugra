/**
 * Multi-Track Copperplate & Risograph NLE Cinema Timeline Dock (`ui://sakugra/atelier.html`).
 * Browser-clean TS (zero `node:*` imports, LF-only), mounted inside `#tab-live`.
 */
import type { CinemaSequenceTimelineSummary } from '@sakugra/contracts';

export interface TimelineMediaMeta { mediaId: string; mimeType: string; label: string; passName?: string; sha256: string; bytesLength: number; }
export interface LoadedTimelineMedia { mimeType: string; dataUrl: string; label: string; sha256: string; passName?: string; }
export type CinemaAovPassKey = 'base_tone' | 'normal' | 'shadow' | 'print';
type ToolRes = { ok: boolean; content: unknown[]; structured: Record<string, unknown>; isError?: boolean };
type ShotEntry = CinemaSequenceTimelineSummary['shots'][number];
export interface TimelineDockContext {
  $: <T extends HTMLElement = HTMLElement>(id: string) => T | null;
  callTool: (name: string, args?: Record<string, unknown>) => Promise<ToolRes>;
  loadMedia: (mediaId: string) => Promise<LoadedTimelineMedia | null>;
  displayPass: (passName: string) => Promise<void>;
  setSplitMode: (enabled: boolean) => void;
  setLiveBanner: (state: 'idle' | 'composing' | 'working' | 'error', label: string, pct?: number, detail?: string) => void;
  setStatus: (msg: string) => void;
  syncContextToModel: (note: string) => Promise<void>;
  getSessionId: () => string;
  getPassMedia: (passName: string) => TimelineMediaMeta | undefined;
}
export interface CinemaTimelineDockState {
  visible: boolean; summary: CinemaSequenceTimelineSummary | null; frame: number; playing: boolean;
  activeShotId: string | null; activeTake: 'A' | 'B'; abWipeActive: boolean; activeAovPass: CinemaAovPassKey; openDrawer: 'none' | 'aov' | 'gate9' | 'burst';
}
export interface CinemaTimelineDockHandle {
  updateTimeline: (summary: CinemaSequenceTimelineSummary) => void;
  setPlayheadFrame: (frame: number, requestRender?: boolean) => void;
  getState: () => CinemaTimelineDockState;
  ingestToolResult: (structured: Record<string, unknown>, content?: unknown[]) => void;
  syncMediaCatalog: (passMap: ReadonlyMap<string, TimelineMediaMeta>) => void;
  reset: () => void;
}

const AOV_KEYS: readonly CinemaAovPassKey[] = ['base_tone', 'normal', 'shadow', 'print'];
const AOV_LABELS: Readonly<Record<CinemaAovPassKey, string>> = { base_tone: 'Base Tone', normal: 'Normals', shadow: 'Shadow', print: 'Print' };
const esc = (s: unknown): string => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c] ?? c));
const pctOf = (f: number, span: number): string => `${(Math.max(0, Math.min(1, f / Math.max(1, span))) * 100).toFixed(3)}%`;
const spanCss = (start: number, frames: number, span: number, minPct = 0): string =>
  `left:${pctOf(start, span)};width:${Math.max(minPct, (Math.max(1, frames) / Math.max(1, span)) * 100).toFixed(3)}%`;

export function formatCinemaTimecode(frame: number, fps = 60): string {
  const r = Math.max(1, Math.round(Number.isFinite(fps) ? fps : 60));
  const f = Math.max(0, Math.floor(Number.isFinite(frame) ? frame : 0));
  const s = Math.floor(f / r);
  const p = (n: number): string => String(n).padStart(2, '0');
  return `${p(Math.floor(s / 60))}:${p(s % 60)}:${p(f % r)}`;
}

function isSummary(raw: unknown): raw is CinemaSequenceTimelineSummary {
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : null;
  return Boolean(o && typeof o.durationFrames === 'number' && o.durationFrames > 0 && Array.isArray(o.shots) && typeof o.id === 'string' && typeof o.fps === 'number');
}

export function extractTimelineSummary(raw: unknown): CinemaSequenceTimelineSummary | null {
  if (!raw || typeof raw !== 'object') return null;
  if (isSummary(raw)) return raw;
  const o = raw as Record<string, unknown>;
  for (const k of ['timeline', 'timelineSummary', 'cinemaTimeline']) if (isSummary(o[k])) return o[k] as CinemaSequenceTimelineSummary;
  return o.snapshot && typeof o.snapshot === 'object' ? extractTimelineSummary(o.snapshot) : null;
}

function decodeB64Json(dataUrl: string): unknown {
  const i = dataUrl.indexOf(',');
  if (i < 0) return null;
  try {
    const bin = atob(dataUrl.slice(i + 1));
    const u8 = new Uint8Array(bin.length);
    for (let k = 0; k < bin.length; k++) u8[k] = bin.charCodeAt(k);
    return JSON.parse(new TextDecoder().decode(u8));
  } catch { return null; }
}

function inlineImg(content?: unknown[]): string | null {
  const b = Array.isArray(content) ? (content as Array<{ type?: string; data?: string; mimeType?: string }>).find((x) => x?.type === 'image' && x.data) : undefined;
  return b?.data ? `data:${b.mimeType || 'image/png'};base64,${b.data}` : null;
}

function normAov(raw: string): CinemaAovPassKey | null {
  const k = raw.trim().toLowerCase();
  if (k === 'base_tone' || k === 'basetone' || k === 'albedo') return 'base_tone';
  if (k === 'normal' || k === 'normals') return 'normal';
  if (k === 'shadow' || k === 'shadows' || k === 'depth') return 'shadow';
  if (k === 'print' || k === 'final' || k === 'beauty') return 'print';
  return null;
}

export function wireCinemaTimelineDock(ctx: TimelineDockContext): CinemaTimelineDockHandle {
  const { $, callTool, loadMedia, displayPass, setSplitMode, setLiveBanner, setStatus, syncContextToModel, getSessionId, getPassMedia } = ctx;
  const txt = (id: string, v: string): void => { const e = $(id); if (e) e.textContent = v; };
  const hide = (id: string, v: boolean): void => { const e = $(id); if (e) e.hidden = v; };
  const setImg = (id: string, src: string, alt?: string): void => { const e = $<HTMLImageElement>(id); if (e) { e.src = src; if (alt) e.alt = alt; e.hidden = false; } };
  const onClick = (id: string, fn: (e: MouseEvent) => void): void => { $(id)?.addEventListener('click', fn as EventListener); };

  let summary: CinemaSequenceTimelineSummary | null = null;
  let frame = 0;
  let playing = false;
  let activeShotId: string | null = null;
  let activeTake: 'A' | 'B' = 'A';
  let abWipe = false;
  let activeAov: CinemaAovPassKey = 'print';
  let drawer: 'none' | 'aov' | 'gate9' | 'burst' = 'none';
  let timer: ReturnType<typeof setInterval> | null = null;
  let inFlight = false;
  let queuedFrame: number | null = null;
  let lastTlMedia = '';
  let lastTlSig = '';

  const frameCache = new Map<string, string>();
  const aovMedia = new Map<CinemaAovPassKey, string>();
  const maxF = (): number => (summary ? Math.max(0, summary.durationFrames - 1) : 0);
  const shotAt = (f: number): ShotEntry | null => !summary?.shots.length ? null
    : (summary.shots.find((s) => f >= s.fromFrame && f <= s.toFrame) ?? (f < summary.shots[0].fromFrame ? summary.shots[0] : summary.shots[summary.shots.length - 1]));
  const shotById = (id?: string | null): ShotEntry | null => (summary && id ? (summary.shots.find((s) => s.id === id) ?? null) : null);

  function showStageImg(url: string, label: string, sha?: string): void {
    hide('lv-empty', true);
    const v = $<HTMLVideoElement>('lv-video'); if (v) { v.pause(); v.hidden = true; }
    setImg('lv-img-a', url, label);
    if (!abWipe) { hide('lv-clip-b', true); hide('lv-wipe-handle', true); hide('lv-tag-b', true); }
    txt('lv-tag-a', label); hide('lv-tag-a', false);
    if (sha) txt('lv-proof-badge', `0 AI pixels · ${sha.slice(0, 10)}`);
  }
  const syncDrawers = (): void => {
    for (const [k, d, b] of [['aov', 'nle-aov-drawer', 'nle-aov-btn'], ['gate9', 'nle-gate9-drawer', 'nle-gate9-btn'], ['burst', 'nle-burst-drawer', 'nle-burst-btn']] as const) {
      hide(d, drawer !== k); $(b)?.setAttribute('aria-pressed', String(drawer === k));
    }
  };
  const stopPlay = (): void => { if (timer !== null) { clearInterval(timer); timer = null; } playing = false; txt('nle-play', 'Play'); $('nle-play')?.setAttribute('aria-pressed', 'false'); };

  function updateReadout(note?: string): void {
    if (!summary) return;
    const shot = shotAt(frame);
    activeShotId = shot?.id ?? null;
    const tc = formatCinemaTimecode(frame, summary.fps);
    txt('nle-tc', tc); txt('nle-frame-read', `F${frame} / ${summary.durationFrames - 1}`);
    const mk = $('nle-merkle');
    if (mk) {
      mk.textContent = shot ? `merkle:${shot.merkleHash.slice(0, 8)}` : `doc:${summary.docSha256.slice(0, 8)}`;
      mk.title = shot ? `Shot ${shot.id} Merkle ${shot.merkleHash}` : `Doc ${summary.docSha256}`;
    }
    $('nle-tracks')?.style.setProperty('--nle-p', (frame / Math.max(1, summary.durationFrames)).toFixed(5));
    const r = $('nle-ruler');
    if (r) { r.setAttribute('aria-valuemax', String(maxF())); r.setAttribute('aria-valuenow', String(frame)); r.setAttribute('aria-valuetext', `${tc} F${frame}`); }
    document.querySelectorAll<HTMLElement>('#nle-shots [data-shot-id]').forEach((el) => el.setAttribute('aria-pressed', String(el.dataset.shotId === activeShotId)));
    txt('nle-shot-bar', note ?? (shot
      ? `Shot ${shot.index + 1}/${summary.shots.length}: ${shot.label} · ${shot.cartridgeCode}${shot.accentCartridgeIds.length ? ` + ${shot.accentCartridgeIds.join(', ')}` : ''} · ${shot.backend} · F${shot.fromFrame}..${shot.toFrame}${shot.heroReveal ? ' · 4f settle' : ''}`
      : `${summary.title} (${summary.width}x${summary.height} @ ${summary.fps}fps)`));
  }

  async function resolveImg(res: Pick<ToolRes, 'structured' | 'content'>, fallbackPass?: string): Promise<{ url: string; sha256: string } | null> {
    const mid = typeof res.structured.mediaId === 'string' ? res.structured.mediaId : typeof res.structured.sightPlateMediaId === 'string' ? res.structured.sightPlateMediaId : '';
    const sha = typeof res.structured.png_sha256 === 'string' ? res.structured.png_sha256 : '';
    if (mid) { const l = await loadMedia(mid); if (l) return { url: l.dataUrl, sha256: l.sha256 || sha }; }
    const inl = inlineImg(res.content);
    if (inl) return { url: inl, sha256: sha };
    const meta = fallbackPass ? getPassMedia(fallbackPass) : undefined;
    if (meta) { const l = await loadMedia(meta.mediaId); if (l) return { url: l.dataUrl, sha256: l.sha256 || sha }; }
    return null;
  }

  async function requestFrame(target: number): Promise<void> {
    if (!summary) return;
    const f = Math.max(0, Math.min(maxF(), Math.round(target)));
    const shot = shotAt(f);
    const key = `${summary.docSha256}:${shot?.merkleHash ?? ''}:${f}:${activeTake}`;
    const label = shot ? `${shot.cartridgeCode} · F${f} · Take ${activeTake}` : `F${f}`;
    const hit = frameCache.get(key);
    if (hit) { showStageImg(hit, label); return; }
    if (inFlight) { queuedFrame = f; return; }
    inFlight = true;
    try {
      const res = await callTool('sakugra_render', { action: 'sequence_frame', frame: f, take: activeTake, shotId: shot?.id, sessionId: getSessionId() });
      const img = res.ok ? await resolveImg(res) : null;
      if (img) {
        if (frameCache.size > 90) { const old = frameCache.keys().next().value; if (old) frameCache.delete(old); }
        frameCache.set(key, img.url); showStageImg(img.url, label, img.sha256);
      }
    } finally {
      inFlight = false;
      const next = queuedFrame; queuedFrame = null;
      if (next !== null && next !== f) void requestFrame(next);
    }
  }

  function setPlayheadFrame(next: number, render = false): void {
    frame = summary ? Math.max(0, Math.min(maxF(), Math.round(next))) : Math.max(0, Math.round(next));
    updateReadout();
    if (render && summary) void requestFrame(frame);
  }

  const renderTracks = (): void => {
    if (!summary) return;
    hide('nle-dock', false);
    const span = Math.max(1, summary.durationFrames);
    txt('nle-seq-title', summary.title || summary.id);
    txt('nle-bpm-read', `${Math.round(summary.bpm)} BPM · ${summary.fps}fps`);
    const ticks = $('nle-ticks');
    if (ticks) {
      const bars = new Set(summary.barFrames), beats = summary.beatFrames.length ? summary.beatFrames : summary.barFrames, step = Math.max(1, Math.ceil(summary.barFrames.length / 8));
      let b = 0;
      ticks.innerHTML = beats.filter((f) => f >= 0 && f < span).map((f) => bars.has(f)
        ? `<span class="nle-tick bar" style="left:${pctOf(f, span)}">${(++b === 1 || (b - 1) % step === 0) ? `<i>B${b}</i>` : ''}</span>`
        : `<span class="nle-tick beat" style="left:${pctOf(f, span)}"></span>`).join('');
    }
    const drop = $('nle-drop-pin');
    if (drop) {
      const ok = summary.climaxDropFrame >= 0 && summary.climaxDropFrame < span;
      drop.hidden = !ok;
      if (ok) { drop.style.left = pctOf(summary.climaxDropFrame, span); drop.title = `Climax drop · F${summary.climaxDropFrame} (${formatCinemaTimecode(summary.climaxDropFrame, summary.fps)})`; }
    }
    const shotsEl = $('nle-shots');
    if (shotsEl) shotsEl.innerHTML = summary.shots.map((s) =>
      `<button type="button" class="nle-shot" data-shot-id="${esc(s.id)}" data-backend="${esc(s.backend)}" data-from="${s.fromFrame}" aria-pressed="${s.id === activeShotId}" style="${spanCss(s.fromFrame, s.toFrame - s.fromFrame + 1, span)}" title="${esc(`${s.label} (${s.cartridgeCode}/${s.backend}) F${s.fromFrame}..${s.toFrame} merkle ${s.merkleHash.slice(0, 10)}`)}"><span class="nle-shot-top"><span class="nle-cart-badge">${esc(s.cartridgeCode)}</span><span class="nle-be-badge">${esc(s.backend)}</span>${s.hasTakeB ? '<span class="nle-ab-mark">A|B</span>' : ''}</span><span class="nle-shot-bot"><span class="nle-shot-lbl">${esc(s.label)}</span><span class="nle-shot-hash">${esc(s.merkleHash.slice(0, 6))}</span></span>${s.heroReveal ? '<span class="nle-settle-tick" title="4-frame settle hold"></span>' : ''}</button>`).join('');
    const transEl = $('nle-trans');
    if (transEl) transEl.innerHTML = summary.shots.filter((s) => s.index > 0).map((s) => {
      const tf = Math.max(0, s.transitionFrames);
      return s.transitionKind === 'HARD_CUT' && tf === 0
        ? `<span class="nle-cut-tick" style="left:${pctOf(s.fromFrame, span)}" title="HARD_CUT -> ${esc(s.label)}"></span>`
        : `<div class="nle-trans-zone" data-trans-kind="${esc(s.transitionKind)}" style="${spanCss(s.fromFrame, Math.max(2, tf), span, 4.5)}" title="${esc(s.transitionKind)} (${tf}f)"><span class="nle-trans-lbl">${esc(s.transitionKind)}</span><button type="button" class="nle-trans-burst" data-trans-burst="${esc(s.id)}" data-trans-frame="${s.fromFrame}">12f Burst</button></div>`;
    }).join('');
    const hitsEl = $('nle-hits');
    if (hitsEl) {
      const byId = new Map(summary.shots.map((s) => [s.id, s]));
      const bridges = summary.audioBridges.map((b) => {
        const t = byId.get(b.shotId); if (!t) return '';
        const off = Math.max(4, Math.abs(Math.round(b.offsetFrames)));
        const sf = b.kind === 'j_cut' ? Math.max(0, t.fromFrame - off) : t.toFrame, ef = b.kind === 'j_cut' ? t.fromFrame : Math.min(span, t.toFrame + off);
        return `<span class="nle-bridge ${b.kind === 'j_cut' ? 'is-jcut' : 'is-lcut'}" style="${spanCss(sf, Math.max(2, ef - sf), span, 2.2)}" title="${esc(`${b.kind.toUpperCase()} ${b.shotId} (${b.offsetFrames}f)`)}">${b.kind === 'j_cut' ? 'J-CUT' : 'L-CUT'}</span>`;
      });
      const pins = summary.hitMarkers.map((m) => {
        const vac = m.kind === 'silence_vacuum', hot = m.kind === 'hero_impact' || m.kind === 'drop';
        const cls = vac ? 'is-vacuum' : hot ? 'is-impact' : m.kind === 'riser' ? 'is-riser' : 'is-ink';
        const st = vac && m.vacuumMs ? spanCss(m.frame, Math.max(2, Math.round((m.vacuumMs / 1000) * summary!.fps)), span, 1.8) : `left:${pctOf(m.frame, span)}`;
        const lbl = vac ? `VAC${m.vacuumMs ? ` ${m.vacuumMs}ms` : ''}` : hot ? 'HIT' : m.kind === 'riser' ? 'RISE' : m.kind.slice(0, 4).toUpperCase();
        return `<button type="button" class="nle-hit ${cls}" data-hit-frame="${m.frame}" data-communicates="${esc(m.communicates)}" style="${st}" title="${esc(`${m.kind}${m.vacuumMs ? ` (${m.vacuumMs}ms)` : ''} F${m.frame}: ${m.communicates}`)}"><span>${esc(lbl)}</span></button>`;
      });
      hitsEl.innerHTML = [...bridges, ...pins].join('');
    }
    const stemsEl = $('nle-stems');
    if (stemsEl) stemsEl.innerHTML = !summary.audioStems.length ? '<div class="nle-stem-empty">No compiled audio stems yet</div>' : summary.audioStems.map((st) =>
      `<div class="nle-stem-row"><div class="nle-stem is-${esc(st.kind)}" data-stem-kind="${esc(st.kind)}" style="${spanCss(st.startFrame, st.endFrame - st.startFrame + 1, span, 4)}" title="${esc(`${st.label} (${st.kind}) F${st.startFrame}..${st.endFrame}`)}"><span class="nle-stem-kind">${esc(st.kind)}</span><span class="nle-stem-lbl">${esc(st.label)}</span></div></div>`).join('');
    updateReadout();
  };

  function setAovUi(pass: CinemaAovPassKey): void {
    activeAov = pass;
    document.querySelectorAll<HTMLElement>('#nle-aov-seg [data-aov]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.aov === pass)));
    document.querySelectorAll<HTMLElement>('#nle-aov-grid [data-aov-cell]').forEach((c) => c.classList.toggle('is-active', c.dataset.aovCell === pass));
  }

  async function applyAovPeel(res: Pick<ToolRes, 'ok' | 'structured' | 'content'>): Promise<void> {
    if (!res.ok) { txt('nle-aov-note', String(res.structured.error ?? '4-Pass AOV Peel unavailable.')); return; }
    let ok = false;
    const list = Array.isArray(res.structured.passes) ? (res.structured.passes as Array<{ passName?: string; name?: string; mediaId?: string; dataBase64?: string }>) : [];
    for (const p of list) {
      const k = normAov(String(p.passName ?? p.name ?? '')); if (!k) continue;
      if (p.dataBase64) { setImg(`nle-aov-img-${k}`, `data:image/png;base64,${p.dataBase64}`); ok = true; }
      else if (p.mediaId) { aovMedia.set(k, p.mediaId); const l = await loadMedia(p.mediaId); if (l) { setImg(`nle-aov-img-${k}`, l.dataUrl); ok = true; } }
    }
    if (!ok) for (const k of AOV_KEYS) {
      const m = getPassMedia(k) ?? (k === 'print' ? getPassMedia('final') : k === 'shadow' ? getPassMedia('depth') : undefined);
      const l = m ? await loadMedia(m.mediaId) : null;
      if (l) { setImg(`nle-aov-img-${k}`, l.dataUrl); ok = true; }
    }
    if (!ok) { const u = inlineImg(res.content); if (u) { setImg('nle-aov-img-print', u); ok = true; } }
    txt('nle-aov-note', ok ? `4-Pass AOV Peel ready at F${frame}: Base Tone, Normals, Shadow, Print.` : `Requested 4-Pass AOV Peel at F${frame}.`);
  }

  const toggleDrawer = (k: 'aov' | 'gate9' | 'burst', forceOpen = false): boolean => {
    if (!forceOpen && drawer === k) { drawer = 'none'; syncDrawers(); return false; }
    drawer = k; syncDrawers(); return true;
  };

  async function triggerAov(): Promise<void> {
    if (!toggleDrawer('aov')) return;
    setAovUi(activeAov);
    setLiveBanner('working', 'AOV PEEL', 40, `Base Tone / Normals / Shadow / Print F${frame}`);
    await applyAovPeel(await callTool('sakugra_render', { action: 'sequence_pass_peel', frame, shotId: shotAt(frame)?.id, sessionId: getSessionId() }));
    setLiveBanner('idle', 'LIVE · READY');
  }

  async function triggerGate9(): Promise<void> {
    if (!toggleDrawer('gate9')) return;
    const known = summary?.sightPlateMediaId || getPassMedia('gate9_plate')?.mediaId || getPassMedia('sight_plate')?.mediaId;
    if (known) { const l = await loadMedia(known); if (l) { setImg('nle-gate9-img', l.dataUrl); txt('nle-gate9-note', `Sight plate ${l.sha256.slice(0, 10)} loaded.`); } }
    const res = await callTool('sakugra_audio', { action: 'gate9_plate', sessionId: getSessionId() });
    if (res.ok) {
      const s = res.structured, found = await resolveImg(res, 'gate9_plate');
      if (found) setImg('nle-gate9-img', found.url);
      const p = s.gate9Pass ?? s.pass, lu = s.integratedLufs ?? s.lufs, pk = s.truePeakDbTp ?? s.truePeak, lr = s.lraLu ?? s.lra;
      const bits = [p !== undefined ? (p ? 'PASS' : 'CHECK') : null, lu !== undefined ? `${Number(lu).toFixed(1)} LUFS` : null, pk !== undefined ? `${Number(pk).toFixed(1)} dBTP` : null, lr !== undefined ? `LRA ${Number(lr).toFixed(1)} LU` : null].filter(Boolean);
      txt('nle-gate9-metrics', bits.length ? bits.join(' · ') : 'Gate 9 Sight Plate loaded');
      txt('nle-gate9-note', 'Inspect sight plate visually alongside loudness metrics.');
    } else if (!known) txt('nle-gate9-note', String(res.structured.error ?? 'Compile sequence audio for Gate 9 sight plate.'));
  }

  async function triggerBurst(shotId?: string, targetFrame?: number, isTrans = false): Promise<void> {
    if (!toggleDrawer('burst', isTrans)) return;
    const f = targetFrame ?? frame, shot = shotById(shotId) ?? shotAt(f);
    txt('nle-burst-meta', `Rendering 12f (${shot?.id ?? `F${f}`})...`);
    setLiveBanner('working', '12F BURST', 45, `12f ${isTrans ? 'transition ' : ''}micro-burst...`);
    const res = await callTool('sakugra_render', { action: 'render_microburst', shotId: shot?.id, frame: f, ...(isTrans ? { transition: true } : {}), sessionId: getSessionId() });
    setLiveBanner(res.ok ? 'idle' : 'error', res.ok ? 'LIVE · READY' : 'BURST ERROR');
    if (!res.ok) { txt('nle-burst-note', String(res.structured.error ?? '12f micro-burst failed.')); return; }
    const found = await resolveImg(res, 'microburst');
    if (found) setImg('nle-burst-img', found.url);
    txt('nle-burst-meta', `${shot ? `${shot.cartridgeCode} · ` : ''}12f${res.structured.distinctFrames ? ` · ${String(res.structured.distinctFrames)} distinct` : ''}`);
    txt('nle-burst-note', '12-frame micro-burst ready for review before full render.');
  }

  const jumpShot = (delta: -1 | 1): void => {
    if (!summary?.shots.length) return;
    const cur = shotAt(frame), t = summary.shots[Math.max(0, Math.min(summary.shots.length - 1, (cur ? cur.index : 0) + delta))];
    if (!t) return;
    setPlayheadFrame(t.fromFrame, true);
    void syncContextToModel(`selected shot ${t.id} (${t.cartridgeCode}) F${t.fromFrame}`);
  };

  onClick('nle-play', () => {
    if (!summary) return;
    if (playing) { stopPlay(); return; }
    playing = true; txt('nle-play', 'Pause'); $('nle-play')?.setAttribute('aria-pressed', 'true');
    const step = Math.max(1, Math.round(summary.fps / 10));
    timer = setInterval(() => { if (!summary || !playing) { stopPlay(); return; } setPlayheadFrame(frame + step >= summary.durationFrames ? 0 : frame + step, true); }, 100);
  });
  onClick('nle-prev', () => { stopPlay(); jumpShot(-1); });
  onClick('nle-next', () => { stopPlay(); jumpShot(1); });
  onClick('nle-ab', () => {
    if (!summary) return;
    abWipe = !abWipe; activeTake = abWipe ? 'B' : 'A';
    $('nle-ab')?.setAttribute('aria-pressed', String(abWipe));
    const shot = shotAt(frame);
    if (!abWipe) { setSplitMode(false); void requestFrame(frame); return; }
    setLiveBanner('working', 'TAKE A/B', 45, `Take A vs B (${shot?.id ?? `F${frame}`})`);
    void callTool('sakugra_render', { action: 'ab_wipe', frame, shotId: shot?.id, sessionId: getSessionId() }).then(async (res) => {
      setLiveBanner(res.ok ? 'idle' : 'error', res.ok ? 'LIVE · READY' : 'A/B ERROR');
      if (res.ok) { setSplitMode(true); await displayPass('take_a'); await syncContextToModel(`Take A/B wipe ${shot?.id ?? 'active'} F${frame}`); }
    });
  });
  onClick('nle-aov-btn', () => { void triggerAov(); });
  onClick('nle-gate9-btn', () => { void triggerGate9(); });
  onClick('nle-burst-btn', () => { void triggerBurst(activeShotId ?? undefined, frame, false); });

  const pickAov = (raw?: string): void => {
    const k = raw ? normAov(raw) : null;
    if (!k) return;
    setAovUi(k);
    const mid = aovMedia.get(k) ?? getPassMedia(k)?.mediaId;
    if (mid) void loadMedia(mid).then((l) => { if (l) showStageImg(l.dataUrl, `${AOV_LABELS[k]} · F${frame}`, l.sha256); });
    else if (getPassMedia(k)) void displayPass(k);
  };
  onClick('nle-aov-seg', (e) => pickAov((e.target as HTMLElement).closest<HTMLElement>('[data-aov]')?.dataset.aov));
  onClick('nle-aov-grid', (e) => pickAov((e.target as HTMLElement).closest<HTMLElement>('[data-aov-cell]')?.dataset.aovCell));
  onClick('nle-shots', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-shot-id]');
    if (!b?.dataset.shotId) return;
    stopPlay(); const f = Number(b.dataset.from ?? 0); setPlayheadFrame(f, true);
    void syncContextToModel(`scrubbed shot ${b.dataset.shotId} F${f}`);
  });
  onClick('nle-trans', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-trans-burst]');
    if (!b?.dataset.transBurst) return;
    stopPlay(); const f = Number(b.dataset.transFrame ?? frame); setPlayheadFrame(f, false);
    void triggerBurst(b.dataset.transBurst, f, true);
  });
  onClick('nle-hits', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-hit-frame]');
    if (!b?.dataset.hitFrame) return;
    stopPlay(); const f = Number(b.dataset.hitFrame); setPlayheadFrame(f, true);
    if (b.dataset.communicates) updateReadout(`Hit F${f}: ${b.dataset.communicates}`);
  });

  const ruler = $('nle-ruler');
  if (ruler) {
    const scrub = (x: number, render: boolean): void => {
      if (!summary) return;
      const r = ruler.getBoundingClientRect();
      setPlayheadFrame(Math.min(maxF(), Math.floor(Math.max(0, Math.min(0.999999, (x - r.left) / Math.max(1, r.width))) * summary.durationFrames)), render);
    };
    ruler.addEventListener('pointerdown', (e) => { stopPlay(); ruler.setPointerCapture(e.pointerId); scrub(e.clientX, false); });
    ruler.addEventListener('pointermove', (e) => { if (ruler.hasPointerCapture(e.pointerId)) scrub(e.clientX, false); });
    ruler.addEventListener('pointerup', (e) => { if (ruler.hasPointerCapture(e.pointerId)) scrub(e.clientX, true); });
    ruler.addEventListener('keydown', (e) => {
      if (!summary) return;
      const step = e.shiftKey ? 10 : 1;
      const next = e.key === 'ArrowLeft' ? frame - step : e.key === 'ArrowRight' ? frame + step : e.key === 'Home' ? 0 : e.key === 'End' ? maxF() : null;
      if (next !== null) { e.preventDefault(); stopPlay(); setPlayheadFrame(next, true); }
    });
  }

  const sigOf = (t: CinemaSequenceTimelineSummary): string =>
    `${t.id}|${t.docSha256}|${t.durationFrames}|${t.climaxDropFrame}|${t.sightPlateMediaId ?? ''}|${t.wavMediaId ?? ''}|${t.shots.length}|${t.hitMarkers.length}|${t.audioStems.length}|${t.audioBridges.length}`;

  function hydrateMedia(mediaId: string): void {
    if (!mediaId || mediaId === lastTlMedia) return;
    lastTlMedia = mediaId;
    void loadMedia(mediaId).then((l) => { const s = l ? extractTimelineSummary(decodeB64Json(l.dataUrl)) : null; if (s) updateTimeline(s); });
  }

  function updateTimeline(next: CinemaSequenceTimelineSummary): void {
    const sig = sigOf(next), dock = $('nle-dock');
    if (sig === lastTlSig && dock && !dock.hidden) return;
    if (!summary || summary.docSha256 !== next.docSha256 || summary.id !== next.id) frameCache.clear();
    summary = next; lastTlSig = sig;
    if (frame >= next.durationFrames) frame = 0;
    renderTracks();
    setStatus(`Cinema sequence: ${next.title} (${next.shots.length} shots, ${next.durationFrames}f @ ${next.fps}fps)`);
  }

  function ingestToolResult(structured: Record<string, unknown>, content?: unknown[]): void {
    const s = extractTimelineSummary(structured);
    if (s) updateTimeline(s);
    if (Array.isArray(structured.events)) {
      for (const ev of structured.events as Array<{ passName?: string; mediaId?: string }>) {
        if (ev?.passName === 'cinema_timeline' && typeof ev.mediaId === 'string' && ev.mediaId) hydrateMedia(ev.mediaId);
      }
    }
    const kind = typeof structured.kind === 'string' ? structured.kind : '';
    if ((kind === 'render_sequence_pass_peel' || kind === 'render_pass_peel') && drawer === 'aov') void applyAovPeel({ ok: true, structured, content: content ?? [] });
  }

  function syncMediaCatalog(passMap: ReadonlyMap<string, TimelineMediaMeta>): void {
    const tl = passMap.get('cinema_timeline');
    if (tl) hydrateMedia(tl.mediaId);
  }

  function reset(): void {
    stopPlay(); summary = null; frame = 0; activeShotId = null; activeTake = 'A'; abWipe = false;
    drawer = 'none'; lastTlMedia = ''; lastTlSig = '';
    frameCache.clear(); aovMedia.clear();
    hide('nle-dock', true); syncDrawers();
  }

  return {
    updateTimeline, setPlayheadFrame, ingestToolResult, syncMediaCatalog, reset,
    getState: () => ({ visible: Boolean(summary), summary, frame, playing, activeShotId, activeTake, abWipeActive: abWipe, activeAovPass: activeAov, openDrawer: drawer }),
  };
}
