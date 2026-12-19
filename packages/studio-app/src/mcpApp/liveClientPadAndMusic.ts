/**
 * Stylus Draw-Over Pad & Sakugra Music Studio wiring for the attached MCP App Live Viewer.
 * Keeps `liveClient.ts` cleanly under 35 KB while fixing `{ x, y }` stroke validation,
 * eraser / Mirror X / guides, Glass-Box Audio Peel, drop-marker drag, and 7-cue Audio Mocap.
 */

export interface PadMusicHost {
  $: <T extends HTMLElement = HTMLElement>(id: string) => T | null;
  callTool: (name: string, args?: Record<string, unknown>) => Promise<{ ok: boolean; content: unknown[]; structured: Record<string, unknown> }>;
  setRows: (id: string, rows: [string, unknown][]) => void;
  setLiveBanner: (state: 'idle' | 'composing' | 'working' | 'error', label: string, pct?: number, detail?: string) => void;
  syncContextToModel: (note: string) => Promise<void>;
  getSessionId: () => string;
}

interface SketchPt {
  x: number;
  y: number;
}
interface Stroke {
  layer: string;
  points: SketchPt[];
}

const PEEL_NOTES: Record<string, string> = {
  score: 'Score pass: tonal bars, harmonic tension curve, and frame-locked drop anchor.',
  stems: 'Stems pass: isolated foreground streams (S1 <= 3 streams, bed ducked -9 dB).',
  space: 'Space pass: true-stereo pre-delayed hall/chamber bloom (200 Hz wet HPF, mono sub).',
  master: 'Master pass: -14 LUFS / <= -1 dBTP limiter + Gate 9 acoustic sight verified.',
};

const MOCAP_CUES = [
  { idx: 1, key: 'feeling', prompt: 'Type a story arc of 7 words or fewer (e.g. "rain hits iron, held breath, bell breaks").', fallback: 'ink dries, breath held, bell breaks' },
  { idx: 2, key: 'palette', prompt: 'Pick a sonic palette (S-A1..S-F1, S-rave, or classic/somber/aggressive).', fallback: 'S-B1' },
  { idx: 3, key: 'tempo', prompt: 'Enter tempo BPM (60..174) or tap rhythm.', fallback: '120' },
  { idx: 4, key: 'drop', prompt: 'Enter climax drop percentage (60..85%) or frame number.', fallback: '68' },
  { idx: 5, key: 'hero', prompt: 'Name the hero impact sound (e.g. sub drop + glass bell).', fallback: 'sub drop and glass bell' },
  { idx: 6, key: 'space', prompt: 'Describe the room tail (dry woodblock, stone chamber, abyssal hall).', fallback: 'stone chamber' },
  { idx: 7, key: 'pick', prompt: 'Choose Take A (faithful) or Take B (wildcard contrast).', fallback: 'A' },
] as const;

export function wirePadAndMusic(host: PadMusicHost): void {
  const { $, callTool, setRows, setLiveBanner, syncContextToModel, getSessionId } = host;

  // ---- Stylus Draw-Over Pad (object `{ x, y }` points matching validateSketchDocument) ----
  const strokes: Stroke[] = [];
  let padMode = 'form';
  let padOpen = false;
  let mirrorX = false;
  let drawing = false;
  let activeStroke: Stroke | null = null;
  let activeMirrorStroke: Stroke | null = null;

  function drawGuides(): void {
    const g = $<HTMLCanvasElement>('lv-guides');
    const ink = $<HTMLCanvasElement>('lv-ink');
    if (!g || !ink) return;
    g.width = ink.width;
    g.height = ink.height;
    const ctx = g.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, g.width, g.height);
    const kind = $<HTMLSelectElement>('lv-guide-pick')?.value || 'thirds';
    if (kind === 'none') return;
    const w = g.width, h = g.height;
    ctx.save();
    ctx.strokeStyle = 'rgba(30, 63, 115, 0.36)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 4]);
    const line = (x1: number, y1: number, x2: number, y2: number): void => {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    };
    if (kind === 'thirds') {
      line(w / 3, 0, w / 3, h); line((2 * w) / 3, 0, (2 * w) / 3, h);
      line(0, h / 3, w, h / 3); line(0, (2 * h) / 3, w, (2 * h) / 3);
    } else if (kind === 'perspective_1pt') {
      const vx = w * 0.5, vy = h * 0.45;
      line(0, vy, w, vy);
      for (let i = 0; i <= 8; i++) {
        const a = (i / 8) * Math.PI * 2;
        line(vx, vy, vx + Math.cos(a) * w, vy + Math.sin(a) * h);
      }
    } else if (kind === 'perspective_2pt') {
      const hy = h * 0.48;
      line(0, hy, w, hy);
      for (const y of [0, h * 0.25, h * 0.75, h]) {
        line(w * 0.04, hy, w, y);
        line(w * 0.96, hy, 0, y);
      }
    } else if (kind === 'head_loomis') {
      const cx = w * 0.5, cy = h * 0.46, r = Math.min(w, h) * 0.28;
      ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
      line(cx, cy - r * 1.2, cx, cy + r * 1.45);
      line(cx - r, cy, cx + r, cy);
      line(cx - r * 0.8, cy + r * 0.65, cx + r * 0.8, cy + r * 0.65);
    } else if (kind === 'figure_gesture') {
      const cx = w * 0.5;
      line(cx, h * 0.08, cx, h * 0.92);
      for (const f of [0.18, 0.34, 0.52, 0.72]) line(cx - w * 0.22, h * f, cx + w * 0.22, h * f);
    }
    if (mirrorX) {
      ctx.strokeStyle = 'rgba(214, 54, 31, 0.45)';
      line(w * 0.5, 0, w * 0.5, h);
    }
    ctx.restore();
  }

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
      ctx.moveTo(st.points[0].x * ink.width, st.points[0].y * ink.height);
      for (let i = 1; i < st.points.length; i++) ctx.lineTo(st.points[i].x * ink.width, st.points[i].y * ink.height);
      ctx.stroke();
    }
  }

  function eraseNear(p: SketchPt): void {
    const rad2 = 0.045 * 0.045;
    for (let i = strokes.length - 1; i >= 0; i--) {
      if (strokes[i].points.some((q) => (q.x - p.x) ** 2 + (q.y - p.y) ** 2 <= rad2)) {
        strokes.splice(i, 1);
      }
    }
  }

  const stage = $('lv-stage');
  $('lv-draw-btn')?.addEventListener('click', () => {
    padOpen = !padOpen;
    $('lv-draw-btn')?.setAttribute('aria-pressed', String(padOpen));
    const layer = $('lv-pad-layer'); if (layer) layer.hidden = !padOpen;
    const bar = $('lv-pad-bar'); if (bar) bar.hidden = !padOpen;
    const ink = $<HTMLCanvasElement>('lv-ink');
    if (ink && padOpen && stage) {
      ink.width = Math.max(320, stage.clientWidth || 480);
      ink.height = Math.max(240, stage.clientHeight || 360);
      drawGuides();
      redrawPad();
    }
  });

  document.querySelectorAll('#lv-pad-modes [data-pad-mode]').forEach((b) =>
    b.addEventListener('click', () => {
      padMode = (b as HTMLElement).dataset.padMode || 'form';
      document.querySelectorAll('#lv-pad-modes [data-pad-mode]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    }),
  );

  $('lv-mirror')?.addEventListener('click', (e) => {
    mirrorX = !mirrorX;
    (e.currentTarget as HTMLElement).setAttribute('aria-pressed', String(mirrorX));
    drawGuides();
  });

  $('lv-guide-pick')?.addEventListener('change', () => drawGuides());

  const inkCanvas = $<HTMLCanvasElement>('lv-ink');
  if (inkCanvas) {
    const pt = (e: PointerEvent): SketchPt => {
      const r = inkCanvas.getBoundingClientRect();
      return {
        x: Math.round(Math.max(0, Math.min(1, (e.clientX - r.left) / Math.max(1, r.width))) * 10000) / 10000,
        y: Math.round(Math.max(0, Math.min(1, (e.clientY - r.top) / Math.max(1, r.height))) * 10000) / 10000,
      };
    };
    inkCanvas.addEventListener('pointerdown', (e) => {
      inkCanvas.setPointerCapture(e.pointerId);
      drawing = true;
      const p = pt(e);
      if (padMode === 'eraser') {
        eraseNear(p);
        redrawPad();
        return;
      }
      const layer = padMode === 'redline' ? 'redline_fix' : padMode === 'crease' ? 'crease' : 'silhouette';
      activeStroke = { layer, points: [p] };
      strokes.push(activeStroke);
      if (mirrorX) {
        activeMirrorStroke = { layer, points: [{ x: Math.round((1 - p.x) * 10000) / 10000, y: p.y }] };
        strokes.push(activeMirrorStroke);
      } else {
        activeMirrorStroke = null;
      }
      redrawPad();
    });
    inkCanvas.addEventListener('pointermove', (e) => {
      if (!drawing) return;
      const p = pt(e);
      if (padMode === 'eraser') {
        eraseNear(p);
        redrawPad();
        return;
      }
      if (!activeStroke) return;
      activeStroke.points.push(p);
      if (activeMirrorStroke) activeMirrorStroke.points.push({ x: Math.round((1 - p.x) * 10000) / 10000, y: p.y });
      redrawPad();
    });
    inkCanvas.addEventListener('pointerup', () => { drawing = false; activeStroke = null; activeMirrorStroke = null; });
  }

  $('lv-pad-undo')?.addEventListener('click', () => { strokes.pop(); redrawPad(); });
  $('lv-pad-clear')?.addEventListener('click', () => { strokes.length = 0; redrawPad(); });
  $('lv-pad-apply')?.addEventListener('click', async () => {
    const valid = strokes.filter((s) => s.points.length >= 2);
    if (valid.length === 0) {
      setLiveBanner('error', 'SKETCH EMPTY', 100, 'Draw at least one stroke first.');
      return;
    }
    const mode = padMode === 'redline' ? 'redline_fix' : 'silhouette_3d';
    const craftAssist = Number($<HTMLInputElement>('lv-assist')?.value ?? 60);
    setLiveBanner('working', 'APPLYING SKETCH', 35, 'Lifting strokes into 3D normals...');
    const res = await callTool('sakugra_sketch', {
      sessionId: getSessionId(),
      mode,
      craftAssist,
      strokes: valid.map((s) => ({ layer: s.layer, points: s.points })),
    });
    if (!res.ok) {
      const errText = String(res.structured.error ?? (res.content[0] as { text?: string } | undefined)?.text ?? 'Sketch failed');
      setLiveBanner('error', 'SKETCH ERROR', 100, errText);
      return;
    }
    setLiveBanner('idle', 'LIVE · READY');
    const summaryBbox = valid.map((s) => {
      const xs = s.points.map((q) => q.x), ys = s.points.map((q) => q.y);
      return `${s.layer}[${Math.min(...xs).toFixed(2)},${Math.min(...ys).toFixed(2)}..${Math.max(...xs).toFixed(2)},${Math.max(...ys).toFixed(2)}]`;
    }).join(', ');
    await syncContextToModel(`user applied ${valid.length} ${mode} stroke(s): ${summaryBbox}`);
  });

  // ---- Sakugra Music Studio (Complete Controls + Audio Peel + Drop Drag + 7-Cue Mocap) ----
  let activeSoundCart = 'classic';
  let lastScoreRef: string | null = null;
  let lastRenderRef: string | null = null;
  let lastRecipeJson = '';
  let dropPct = 67;
  let mocapStep = 0;
  const mocapAnswers: Record<string, string> = {};

  function updateDropReadout(): void {
    const handle = $('mu-drop-handle');
    if (handle) {
      handle.style.left = `${dropPct}%`;
      handle.setAttribute('aria-valuenow', String(Math.round(dropPct)));
    }
    const read = $('mu-drop-read');
    if (read) read.textContent = ['classic', 'somber', 'aggressive'].includes(activeSoundCart) ? 'No drop (standalone)' : `Drop @ ${Math.round(dropPct)}%`;
  }

  function renderMocapCue(): void {
    const cue = MOCAP_CUES[Math.min(mocapStep, MOCAP_CUES.length - 1)];
    const title = $('mu-mocap-cue'); if (title) title.textContent = `Cue ${cue.idx} / ${MOCAP_CUES.length} · ${cue.key}`;
    const inst = $('mu-mocap-inst'); if (inst) inst.textContent = cue.prompt;
    const inp = $<HTMLInputElement>('mu-mocap-input'); if (inp) inp.placeholder = cue.fallback;
  }

  $('mu-carts')?.addEventListener('click', (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-scart]');
    if (!b?.dataset.scart) return;
    activeSoundCart = b.dataset.scart;
    document.querySelectorAll('#mu-carts [data-scart]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    updateDropReadout();
  });

  $('mu-compose')?.addEventListener('click', async () => {
    const arc = $<HTMLInputElement>('mu-arc')?.value.trim() || 'ink dries, breath held, bell breaks';
    const isTune = ['classic', 'somber', 'aggressive'].includes(activeSoundCart);
    const r = await callTool('sakugra_compose_score', {
      arc, durationFrames: 1200, seed: 2718, sessionId: getSessionId(),
      ...(isTune ? { mood: activeSoundCart } : { sonicCartridge: activeSoundCart, snapToPicture: true }),
    });
    if (r.ok && typeof r.structured.scoreRef === 'string') {
      lastScoreRef = r.structured.scoreRef;
      lastRecipeJson = JSON.stringify({ scoreRef: lastScoreRef, arc, sonicCartridge: activeSoundCart, dropPct, seed: 2718, sha256: r.structured.scoreSha256 }, null, 2);
      const rb = $<HTMLButtonElement>('mu-render'); if (rb) rb.disabled = false;
      const rc = $<HTMLButtonElement>('mu-recipe-copy'); if (rc) rc.disabled = false;
      setRows('mu-score-rows', [['Score', lastScoreRef], ['SHA-256', String(r.structured.scoreSha256 ?? '').slice(0, 16)]]);
      updateDropReadout();
    }
  });

  $('mu-render')?.addEventListener('click', async () => {
    if (!lastScoreRef) return;
    const r = await callTool('sakugra_render_audio', { scoreRef: lastScoreRef, sessionId: getSessionId() });
    if (r.ok) {
      lastRenderRef = String(r.structured.renderRef ?? '');
      const eb = $<HTMLButtonElement>('mu-explain-go'); if (eb) eb.disabled = false;
      const b64 = r.structured.previewAudioBase64;
      const au = $<HTMLAudioElement>('mu-audio');
      if (au && typeof b64 === 'string' && b64) { au.src = `data:audio/wav;base64,${b64}`; au.hidden = false; }
      const mv = $('mu-verdict'); if (mv) mv.textContent = `Gate 9: ${r.structured.gatePass ? 'PASS' : 'CHECK'} · ${String(r.structured.lufs ?? '')} LUFS`;
    }
  });

  $('mu-recipe-copy')?.addEventListener('click', () => {
    if (lastRecipeJson) void navigator.clipboard?.writeText(lastRecipeJson).catch(() => {});
  });

  $('mu-peel')?.addEventListener('click', async (e) => {
    const b = (e.target as HTMLElement).closest<HTMLElement>('[data-apass]');
    if (!b?.dataset.apass) return;
    const pass = b.dataset.apass;
    document.querySelectorAll('#mu-peel [data-apass]').forEach((x) => x.setAttribute('aria-pressed', String(x === b)));
    const note = $('mu-peel-note'); if (note) note.textContent = PEEL_NOTES[pass] ?? '';
    await syncContextToModel(`audio_peel=${pass}`);
  });

  const dropHandle = $('mu-drop-handle');
  const scrub = $('mu-scrub');
  if (dropHandle && scrub) {
    const setDropFromX = (clientX: number): void => {
      const r = scrub.getBoundingClientRect();
      dropPct = Math.max(60, Math.min(85, ((clientX - r.left) / Math.max(1, r.width)) * 100));
      updateDropReadout();
    };
    dropHandle.addEventListener('pointerdown', (e) => {
      dropHandle.setPointerCapture(e.pointerId);
      setDropFromX(e.clientX);
    });
    dropHandle.addEventListener('pointermove', (e) => {
      if (dropHandle.hasPointerCapture(e.pointerId)) setDropFromX(e.clientX);
    });
    dropHandle.addEventListener('pointerup', async () => {
      if (!lastScoreRef) return;
      const toBar = Math.max(1, Math.round((dropPct / 100) * 16));
      await callTool('sakugra_arrange_score', { scoreRef: lastScoreRef, ops: [{ op: 'moveDrop', toBar }], sessionId: getSessionId() });
      await syncContextToModel(`moved climax drop to bar ${toBar} (${Math.round(dropPct)}%)`);
    });
  }

  $('mu-explain-go')?.addEventListener('click', async () => {
    if (!lastRenderRef) return;
    const frame = Number($<HTMLInputElement>('mu-frame')?.value ?? 0);
    const r = await callTool('sakugra_explain_sample', { renderRef: lastRenderRef, frame, sessionId: getSessionId() });
    if (r.ok) setRows('mu-explain-rows', [['Bar / Beat', `${String(r.structured.bar ?? '')} / ${String(r.structured.beat ?? '')}`], ['Section', String(r.structured.section ?? '')]]);
  });
  $('mu-frame')?.addEventListener('input', (e) => { const v = $('mu-frame-val'); if (v) v.textContent = (e.target as HTMLInputElement).value; });

  async function submitMocapCue(val: string): Promise<void> {
    const cue = MOCAP_CUES[Math.min(mocapStep, MOCAP_CUES.length - 1)];
    const clean = val.trim() || cue.fallback;
    mocapAnswers[cue.key] = clean;
    await callTool('sakugra_import', {
      kind: 'take',
      sessionId: getSessionId(),
      take: { kind: 'mocapStep', step: cue.idx, cue: cue.key, value: clean },
    });
    setRows('mu-mocap-out', Object.entries(mocapAnswers).map(([k, v]) => [k, v]));
    if (mocapStep < MOCAP_CUES.length - 1) mocapStep++;
    renderMocapCue();
    await syncContextToModel(`audio_mocap cue ${cue.idx}/${MOCAP_CUES.length} (${cue.key})="${clean}"`);
  }

  $('mu-mocap-send')?.addEventListener('click', () => {
    const inp = $<HTMLInputElement>('mu-mocap-input');
    void submitMocapCue(inp?.value || '');
    if (inp) inp.value = '';
  });
  $('mu-mocap-keep')?.addEventListener('click', () => {
    const cue = MOCAP_CUES[Math.min(mocapStep, MOCAP_CUES.length - 1)];
    void submitMocapCue(mocapAnswers[cue.key] ?? cue.fallback);
  });
  $('mu-mocap-retake')?.addEventListener('click', () => {
    if (mocapStep > 0) mocapStep--;
    renderMocapCue();
  });
  $('mu-mocap-fallback')?.addEventListener('click', () => {
    const cue = MOCAP_CUES[Math.min(mocapStep, MOCAP_CUES.length - 1)];
    void submitMocapCue(cue.fallback);
  });

  updateDropReadout();
  renderMocapCue();
}
