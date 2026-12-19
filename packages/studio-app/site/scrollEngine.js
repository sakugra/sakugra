/* Sakugra v4 Y2K Liquid-Chrome — Detail-Maxed, Zero-Layout-Thrash Scroll Engine (`scrollEngine.js`).
   Zero deps, strict CSP compliant, cached layout metrics (0 DOM reflows per frame!), IntersectionObserver
   off-screen culling, document.hidden sleep, analog SVG tachometer, live FPS/MS meter, foil hover glare,
   draggable Hero OS window, and opt-in pure WebAudio synth SFX. */
(() => {
  'use strict';

  const docEl = document.documentElement;
  const $ = (s, root = document) => root.querySelector(s);
  const $$ = (s, root = document) => Array.from(root.querySelectorAll(s));
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

  // ---------------- Global State & Cached Layout Metrics (Zero Per-Frame Reflow!)
  const state = {
    scrollY: window.scrollY || 0,
    progress: 0,
    vel: 0,
    smoothVel: 0,
    rpm: 850,
    gear: 1,
    ptrX: 0,
    ptrY: 0,
    stageP: 0,
    manualStage: false,
    manualScrollY: 0,
    stageVisible: true,
    vfxMode: 0,
    chaos: 0.45,
    boost: 0,
    holdingBoost: false,
    chill: window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    sfxOn: false,
    fps: 60,
    frameMs: 0.4,
    dragX: 0,
    dragY: 0,
    sparks: [],
  };

  const metrics = {
    vw: innerWidth,
    vh: innerHeight,
    maxScroll: 1,
    tunnelTop: 0,
    tunnelSpan: 1,
    thresholdTop: 520,
    conveyorTop: 0,
    conveyorSpan: 1,
    conveyorMaxX: 0,
    conveyorCardW: 402,
    stageCssW: 640,
    stageCssH: 400,
  };

  const gpu = () => window.__sakugraScrollGpu || null;

  // ---------------- Opt-In Pure WebAudio Deterministic Synth SFX (Zero Audio Files, Starts OFF)
  let audioCtx = null;
  let boostOsc = null;
  let boostGain = null;

  function ensureAudio() {
    if (!state.sfxOn) return null;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function playChirp(freq = 760, endFreq = 1280, dur = 0.065, type = 'triangle', vol = 0.055) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    const o = ac.createOscillator();
    const g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, now);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g);
    g.connect(ac.destination);
    o.start(now);
    o.stop(now + dur + 0.01);
  }

  function setBoostAudio(on) {
    const ac = ensureAudio();
    if (!ac) return;
    const now = ac.currentTime;
    if (on) {
      if (!boostOsc) {
        boostOsc = ac.createOscillator();
        boostGain = ac.createGain();
        boostOsc.type = 'sawtooth';
        boostOsc.frequency.setValueAtTime(110, now);
        boostGain.gain.setValueAtTime(0.001, now);
        boostOsc.connect(boostGain);
        boostGain.connect(ac.destination);
        boostOsc.start(now);
      }
      boostOsc.frequency.exponentialRampToValueAtTime(420, now + 0.55);
      boostGain.gain.linearRampToValueAtTime(0.045, now + 0.12);
    } else if (boostOsc && boostGain) {
      boostGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15);
      const oldOsc = boostOsc;
      boostOsc = null;
      boostGain = null;
      setTimeout(() => { try { oldOsc.stop(); } catch { /* noop */ } }, 180);
    }
  }

  // ---------------- DOM References
  const bgCanvas = $('#chrome-bg');
  const rpmNum = $('[data-rpm-num]');
  const rpmGear = $('[data-rpm-gear]');
  const rpmMod = $('[data-rpm-mod]');
  const rpmFill = $('[data-rpm-fill]');
  const rpmNeedle = $('[data-rpm-needle]');
  const rpmPerf = $('[data-rpm-perf]');
  const rpmLeds = $$('[data-rpm-led]');
  const chillBtn = $('[data-chill-toggle]');
  const sfxBtn = $('[data-sfx-toggle]');
  const railY = $('[data-rail-y]');
  const railPct = $('[data-rail-pct]');
  const railStar = $('[data-rail-star]');
  const railFill = $('[data-rail-fill]');

  const heroWin = $('[data-hero-win]');
  const heroDragHandle = $('[data-hero-drag]');
  const heroResetBtn = $('[data-hero-reset]');
  const heroStatus = $('[data-hero-status]');
  const chromeThreshold = $('[data-chrome-threshold]');

  const stageCanvas = $('#stage-canvas');
  // Standard alpha:true avoids Chromium Viz occlusion-culler hole bug inside position:sticky on mobile!
  const stageCtx = stageCanvas ? stageCanvas.getContext('2d') : null;
  const stageScrub = $('[data-stage-scrub]');
  const stagePct = $('[data-stage-pct]');
  const stageTitle = $('[data-stage-title]');
  const tunnelRunway = $('[data-tunnel-runway]');
  const phaseCards = $$('[data-phase-idx]');
  const aovChips = $$('[data-aov-chip]');

  const conveyorRunway = $('[data-conveyor-runway]');
  const conveyorTrack = $('[data-conveyor-track]');
  const conveyorViewport = $('[data-conveyor-viewport]');
  const engineCards = $$('[data-engine-card]');
  const ribbonA = $('[data-ribbon-a]');
  const ribbonB = $('[data-ribbon-b]');

  // ---------------- Measure Layout Once + On Resize (Eliminates Per-Frame Layout Thrash!)
  function docTop(el) {
    return Math.round(el.getBoundingClientRect().top + (window.scrollY || 0));
  }
  function measureLayout() {
    metrics.vw = innerWidth;
    metrics.vh = innerHeight;
    metrics.maxScroll = Math.max(1, docEl.scrollHeight - innerHeight);
    if (chromeThreshold) {
      metrics.thresholdTop = Math.max(220, docTop(chromeThreshold));
    }
    if (tunnelRunway) {
      metrics.tunnelTop = docTop(tunnelRunway);
      metrics.tunnelSpan = Math.max(1, tunnelRunway.offsetHeight - innerHeight);
    }
    if (conveyorRunway && conveyorTrack) {
      metrics.conveyorTop = docTop(conveyorRunway);
      metrics.conveyorSpan = Math.max(1, conveyorRunway.offsetHeight - innerHeight);
      const vpW = conveyorViewport ? conveyorViewport.clientWidth : innerWidth;
      metrics.conveyorMaxX = Math.max(0, conveyorTrack.scrollWidth - vpW);
      metrics.conveyorCardW = engineCards[0] ? engineCards[0].offsetWidth + 22 : 402;
    }
    if (stageCanvas) {
      const r = stageCanvas.getBoundingClientRect();
      metrics.stageCssW = Math.max(240, r.width);
      metrics.stageCssH = Math.max(150, r.height);
    }
  }
  measureLayout();
  let resizeTimer = 0;
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(measureLayout, 80);
  }, { passive: true });
  window.addEventListener('load', measureLayout, { passive: true });

  // IntersectionObserver: pause #stage-canvas Canvas2D rendering when off-screen!
  if (stageCanvas && typeof IntersectionObserver !== 'undefined') {
    const io = new IntersectionObserver((entries) => {
      state.stageVisible = entries[0]?.isIntersecting !== false;
    }, { rootMargin: '220px 0px' });
    io.observe(stageCanvas);
  }

  // ---------------- Fallback 2D Chrome Backdrop if WebGL2 is unavailable
  let bg2d = null;
  function drawBgFallback(now) {
    if (!bgCanvas || (gpu() && gpu().active)) return;
    if (!bg2d) bg2d = bgCanvas.getContext('2d', { alpha: false });
    if (!bg2d) return;
    const w = Math.max(320, Math.round(metrics.vw * 0.5));
    const h = Math.max(240, Math.round(metrics.vh * 0.5));
    if (bgCanvas.width !== w || bgCanvas.height !== h) { bgCanvas.width = w; bgCanvas.height = h; }
    const g = bg2d.createRadialGradient(w * (0.5 + state.ptrX * 0.14), h * (0.45 + state.ptrY * 0.12), 10, w * 0.5, h * 0.5, Math.max(w, h) * 0.72);
    g.addColorStop(0, '#142758');
    g.addColorStop(0.55, '#090e20');
    g.addColorStop(1, '#05060c');
    bg2d.fillStyle = g;
    bg2d.fillRect(0, 0, w, h);
    const hy = h * 0.58;
    bg2d.strokeStyle = 'rgba(0, 240, 255, 0.24)';
    bg2d.lineWidth = 1;
    for (let i = -8; i <= 8; i++) {
      bg2d.beginPath();
      bg2d.moveTo(w * 0.5 + i * 16, hy);
      bg2d.lineTo(w * 0.5 + i * 130, h);
      bg2d.stroke();
    }
    for (let r = 1; r <= 7; r++) {
      const f = (r / 7 + now * 0.00025 + state.progress * 3) % 1;
      const y = hy + f * f * (h - hy);
      bg2d.beginPath();
      bg2d.moveTo(0, y);
      bg2d.lineTo(w, y);
      bg2d.stroke();
    }
  }

  // ---------------- Chill & SFX Toggles
  const setChill = (on) => {
    state.chill = !!on;
    document.body.classList.toggle('chill-mode', state.chill);
    if (chillBtn) {
      chillBtn.setAttribute('aria-pressed', String(state.chill));
      chillBtn.textContent = state.chill ? 'CHILL' : 'OVERDRIVE';
    }
    if (state.chill) {
      docEl.style.setProperty('--scroll-skew', '0deg');
      docEl.style.setProperty('--scroll-stretch', '1');
      docEl.style.setProperty('--rgb-split', '0px');
    }
  };
  setChill(state.chill);
  if (chillBtn) chillBtn.addEventListener('click', () => { setChill(!state.chill); playChirp(520, 880); });
  if (sfxBtn) {
    sfxBtn.addEventListener('click', () => {
      state.sfxOn = !state.sfxOn;
      sfxBtn.setAttribute('aria-pressed', String(state.sfxOn));
      sfxBtn.textContent = state.sfxOn ? 'SFX: ON' : 'SFX: OFF';
      if (state.sfxOn) playChirp(440, 1180, 0.09, 'triangle', 0.06);
    });
  }

  // ---------------- Holographic Metallic Foil Glare Sweep on Every .win Card
  $$('.win').forEach((win) => {
    win.addEventListener('pointermove', (e) => {
      if (state.chill || metrics.vw <= 980) return;
      const r = win.getBoundingClientRect();
      const x = ((e.clientX - r.left) / Math.max(1, r.width)) * 100;
      const y = ((e.clientY - r.top) / Math.max(1, r.height)) * 100;
      win.style.setProperty('--mx', `${x.toFixed(1)}%`);
      win.style.setProperty('--my', `${y.toFixed(1)}%`);
    }, { passive: true });
  });

  // ---------------- Draggable Hero Y2K OS Window (Desktop)
  if (heroDragHandle && heroWin) {
    let dragging = false;
    let sx = 0, sy = 0, ox = 0, oy = 0;
    heroDragHandle.addEventListener('pointerdown', (e) => {
      if (metrics.vw <= 980 || (e.target && e.target.closest('button'))) return;
      dragging = true;
      sx = e.clientX;
      sy = e.clientY;
      ox = state.dragX;
      oy = state.dragY;
      heroDragHandle.setPointerCapture(e.pointerId);
      playChirp(620, 920, 0.04);
    });
    heroDragHandle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      state.dragX = clamp(ox + (e.clientX - sx), -160, 120);
      state.dragY = clamp(oy + (e.clientY - sy), -70, 90);
    });
    const endDrag = () => { dragging = false; };
    heroDragHandle.addEventListener('pointerup', endDrag);
    heroDragHandle.addEventListener('pointercancel', endDrag);
  }
  if (heroResetBtn) {
    heroResetBtn.addEventListener('click', () => {
      state.dragX = 0;
      state.dragY = 0;
      playChirp(980, 520, 0.06);
      spawnSparks(14);
    });
  }

  const HERO_MODES = ['RAYMARCH_CHROME.SYS', 'BLENDER_53_BRIDGE.DLL', 'VFX_PASS_GRAPH.EXE', 'VERLET_MOCAP_18B.DRV', 'DSP_SYNTH_S5.WAV'];
  let heroModeIdx = 0;
  $$('[data-win-shake]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const win = btn.closest('.win');
      if (!win) return;
      win.classList.remove('shake');
      void win.offsetWidth;
      win.classList.add('shake');
      playChirp(260, 120, 0.08, 'sawtooth', 0.04);
      spawnSparks(20);
    });
  });
  $$('[data-hero-cycle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      heroModeIdx = (heroModeIdx + 1) % HERO_MODES.length;
      if (heroStatus) heroStatus.textContent = HERO_MODES[heroModeIdx];
      setVfxMode((state.vfxMode + 1) % 6);
      spawnSparks(24);
    });
  });

  // ---------------- Pointer & Touch Tracking
  const onPointer = (cx, cy) => {
    state.ptrX = clamp((cx / Math.max(1, metrics.vw)) * 2 - 1, -1, 1);
    state.ptrY = clamp((cy / Math.max(1, metrics.vh)) * 2 - 1, -1, 1);
  };
  window.addEventListener('pointermove', (e) => onPointer(e.clientX, e.clientY), { passive: true });
  window.addEventListener('touchmove', (e) => {
    if (e.touches && e.touches[0]) onPointer(e.touches[0].clientX, e.touches[0].clientY);
  }, { passive: true });

  // ---------------- Detail-Maxed 5-Phase Exploding Studio Monitor (`#stage-canvas`)
  const PHASES = [
    { code: '01 // 3D SCENE ENGINE', label: 'Perspective 3D primitives, .OBJ/.GLB & 60fps buildFrame' },
    { code: '02 // BLENDER 5.3 + AOV', label: 'Live bpy recipes + Base Tone / Normals / Depth peel' },
    { code: '03 // GPU VFX GRAPH', label: 'Chainable Chrome, Sobel ASCII, CRT, Prism & Impact passes' },
    { code: '04 // RIG, CLOTH & MOCAP', label: '18-bone 3D skeleton, 6x7 Verlet cloth & webcam retarget' },
    { code: '05 // DSP AUDIO + MP4 SEAL', label: 'Phase-accumulator synths, NLE cuts & SHA-256 C2PA receipt' },
  ];

  // Live 6x7 Verlet cloth mesh + peak-hold spectrum bars
  const clothW = 7;
  const clothH = 6;
  const clothPts = Array.from({ length: clothW * clothH }, (_, i) => {
    const x = (i % clothW) / (clothW - 1);
    const y = Math.floor(i / clothW) / (clothH - 1);
    return { x, y, ox: x, oy: y };
  });
  const specPeaks = new Float32Array(36).fill(0.2);

  function stepCloth(t, wind) {
    for (let j = 0; j < clothH; j++) {
      for (let i = 0; i < clothW; i++) {
        const pt = clothPts[j * clothW + i];
        if (j === 0) { pt.x = i / (clothW - 1); pt.y = 0; continue; }
        const vx = (pt.x - pt.ox) * 0.94;
        const vy = (pt.y - pt.oy) * 0.94;
        pt.ox = pt.x;
        pt.oy = pt.y;
        pt.x += vx + (Math.sin(t * 4.2 + j * 0.9 + i * 0.6) * 0.0042 + wind * 0.015);
        pt.y += vy + 0.005;
      }
    }
    const restX = 1 / (clothW - 1);
    const restY = 1 / (clothH - 1);
    for (let iter = 0; iter < 3; iter++) {
      for (let j = 0; j < clothH; j++) {
        for (let i = 0; i < clothW; i++) {
          const a = clothPts[j * clothW + i];
          if (i + 1 < clothW) {
            const b = clothPts[j * clothW + i + 1];
            const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-4;
            const diff = ((d - restX) / d) * 0.5;
            if (j > 0) { a.x += dx * diff; a.y += dy * diff; b.x -= dx * diff; b.y -= dy * diff; }
          }
          if (j + 1 < clothH) {
            const b = clothPts[(j + 1) * clothW + i];
            const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || 1e-4;
            const diff = ((d - restY) / d) * 0.5;
            if (j > 0) { a.x += dx * diff; a.y += dy * diff; }
            b.x -= dx * diff; b.y -= dy * diff;
          }
        }
      }
    }
  }

  function spawnSparks(count) {
    if (state.chill) return;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.5 + Math.random() * 8.0;
      state.sparks.push({
        x: 0.5 + state.ptrX * 0.25,
        y: 0.5 + state.ptrY * 0.2,
        vx: Math.cos(a) * sp * 0.004,
        vy: Math.sin(a) * sp * 0.004,
        life: 1,
        col: ['#00f0ff', '#c6ff00', '#ff2cf5', '#ff2d20', '#ffffff'][i % 5],
      });
    }
  }

  let lastPhase = -1;
  function renderStageMonitor(now) {
    if (!stageCanvas || !stageCtx || !state.stageVisible) return;
    const dpr = Math.min(1.75, devicePixelRatio || 1);
    const w = Math.max(300, Math.round(metrics.stageCssW * dpr));
    const h = Math.max(190, Math.round(metrics.stageCssH * dpr));
    if (stageCanvas.width !== w || stageCanvas.height !== h) {
      stageCanvas.width = w;
      stageCanvas.height = h;
    }
    const ctx = stageCtx;
    const p = state.stageP;
    const phaseIdx = Math.min(4, Math.floor(p * 5));
    const localP = p * 5 - phaseIdx;
    const t = state.chill ? 0.5 : now * 0.001;

    if (phaseIdx !== lastPhase) {
      lastPhase = phaseIdx;
      if (stageTitle) stageTitle.textContent = PHASES[phaseIdx].code;
      phaseCards.forEach((c, idx) => c.classList.toggle('active', idx === phaseIdx));
    }
    if (stagePct) stagePct.textContent = `${Math.round(p * 100)}%`;
    if (stageScrub && !state.manualStage) stageScrub.value = String(Math.round(p * 1000));

    // Exploding corner AOV chips
    const explode = (phaseIdx === 1 ? 1 : 0.25) + Math.min(0.8, Math.abs(state.smoothVel) * 3.5) + state.boost * 0.65;
    const dirs = [[-1, -1], [1, -1], [-1, 1], [1, 1]];
    for (let idx = 0; idx < aovChips.length; idx++) {
      const [dx, dy] = dirs[idx % 4];
      const tx = state.chill ? 0 : dx * explode * 9 + state.ptrX * 7;
      const ty = state.chill ? 0 : dy * explode * 7 + state.ptrY * 5;
      const rot = state.chill ? 0 : dx * (explode * 3.8 + state.smoothVel * 12);
      aovChips[idx].style.transform = `translate3d(${tx.toFixed(1)}px,${ty.toFixed(1)}px,0) rotate(${rot.toFixed(1)}deg)`;
    }

    ctx.fillStyle = '#050712';
    ctx.fillRect(0, 0, w, h);

    // Subtle technical blueprint grid + radial crosshair
    ctx.strokeStyle = 'rgba(0, 240, 255, 0.14)';
    ctx.lineWidth = Math.max(1, dpr * 0.75);
    const step = Math.round(w / 16);
    const shift = (t * 24 + p * 220) % step;
    ctx.beginPath();
    for (let x = shift - step; x < w + step; x += step) { ctx.moveTo(x, 0); ctx.lineTo(x, h); }
    for (let y = (shift * 0.7) % step; y < h; y += step) { ctx.moveTo(0, y); ctx.lineTo(w, y); }
    ctx.stroke();

    const cx = w * 0.5 + state.ptrX * w * 0.05;
    const cy = h * 0.5 + state.ptrY * h * 0.04;
    const rad = Math.min(w, h) * 0.28;

    const proj = (x, y, z, rx, ry) => {
      const cy0 = Math.cos(ry), sy0 = Math.sin(ry);
      const x1 = x * cy0 - z * sy0;
      const z1 = x * sy0 + z * cy0;
      const cx0 = Math.cos(rx), sx0 = Math.sin(rx);
      const y2 = y * cx0 - z1 * sx0;
      const z2 = y * sx0 + z1 * cx0;
      const k = 3.2 / (4.4 - z2);
      return [cx + x1 * rad * k, cy + y2 * rad * k, z2];
    };

    if (phaseIdx === 0 || phaseIdx === 2) {
      const ry = t * 1.05 + p * 8 + state.ptrX * 1.4;
      const rx = 0.35 + Math.sin(t * 0.8) * 0.25 + state.ptrY * 0.9;
      const burst = 1 + localP * 0.28 + state.boost * 0.4;
      const segU = 18;
      const segV = 9;
      // Outer rotating wireframe torus + inner core octahedron
      for (let iu = 0; iu < segU; iu++) {
        const u0 = (iu / segU) * Math.PI * 2;
        const u1 = ((iu + 1) / segU) * Math.PI * 2;
        for (let iv = 0; iv < segV; iv++) {
          const v0 = (iv / segV) * Math.PI * 2;
          const pt = (u, v) => {
            const R = 1.04 * burst;
            const r = 0.34 * (1 + 0.18 * Math.sin(u * 3 + t * 2));
            return proj((R + r * Math.cos(v)) * Math.cos(u), (R + r * Math.cos(v)) * Math.sin(u), r * Math.sin(v), rx, ry);
          };
          const a = pt(u0, v0), b = pt(u1, v0), c = pt(u0, ((iv + 1) / segV) * Math.PI * 2);
          ctx.strokeStyle = phaseIdx === 2
            ? (iu % 3 === 0 ? '#ff2cf5' : iu % 2 === 0 ? '#c6ff00' : '#00f0ff')
            : (a[2] > 0 ? 'rgba(0, 240, 255, 0.9)' : 'rgba(120, 165, 255, 0.32)');
          ctx.lineWidth = Math.max(1, (a[2] > 0 ? 1.7 : 0.85) * dpr);
          ctx.beginPath();
          ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.lineTo(c[0], c[1]);
          ctx.stroke();
        }
      }
      // Inner spinning chrome octahedron + vertex coordinate tags
      const oct = [[0,0.68,0],[0,-0.68,0],[0.68,0,0],[-0.68,0,0],[0,0,0.68],[0,0,-0.68]].map((v) => proj(v[0], v[1], v[2], -rx * 1.4, -ry * 1.5));
      const octE = [[0,2],[0,3],[0,4],[0,5],[1,2],[1,3],[1,4],[1,5],[2,4],[4,3],[3,5],[5,2]];
      ctx.strokeStyle = '#ff2cf5';
      ctx.lineWidth = 2 * dpr;
      ctx.beginPath();
      for (const [a, b] of octE) { ctx.moveTo(oct[a][0], oct[a][1]); ctx.lineTo(oct[b][0], oct[b][1]); }
      ctx.stroke();
      // 3D Axis Tripod at origin
      const o0 = proj(0, 0, 0, rx, ry);
      const ax = [
        [proj(0.95, 0, 0, rx, ry), '#ff2d20', 'X'],
        [proj(0, -0.95, 0, rx, ry), '#c6ff00', 'Y'],
        [proj(0, 0, 0.95, rx, ry), '#00f0ff', 'Z'],
      ];
      ctx.font = `800 ${Math.round(9.5 * dpr)}px monospace`;
      for (const [end, col, lbl] of ax) {
        ctx.strokeStyle = col;
        ctx.lineWidth = 2.2 * dpr;
        ctx.beginPath(); ctx.moveTo(o0[0], o0[1]); ctx.lineTo(end[0], end[1]); ctx.stroke();
        ctx.fillStyle = col;
        ctx.fillText(lbl, end[0] + 4 * dpr, end[1] + 3 * dpr);
      }

      if (phaseIdx === 2) {
        // Diagonal Live VFX Shader Split + Floating Node Graph Wire Diagram!
        const wipeX = w * (0.2 + 0.6 * (0.5 + 0.5 * Math.sin(t * 1.3 + localP * 4)));
        ctx.save();
        ctx.beginPath(); ctx.rect(wipeX, 0, w - wipeX, h); ctx.clip();
        ctx.fillStyle = 'rgba(4, 7, 16, 0.8)';
        ctx.fillRect(wipeX, 0, w - wipeX, h);
        ctx.font = `700 ${Math.round(10.5 * dpr)}px monospace`;
        const glyphs = ['/', '\\', '|', '+', '#', '@', '*', ':'];
        for (let gy = 18 * dpr; gy < h; gy += 15 * dpr) {
          for (let gx = Math.floor(wipeX / (14 * dpr)) * 14 * dpr; gx < w; gx += 14 * dpr) {
            const d = Math.hypot(gx - cx, gy - cy) / rad;
            if (d < 1.55) {
              ctx.fillStyle = d < 0.72 ? '#c6ff00' : '#00f0ff';
              ctx.fillText(glyphs[Math.abs(Math.floor(d * 10 + t * 5 + gx * 0.02)) % glyphs.length], gx, gy);
            }
          }
        }
        ctx.restore();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 3 * dpr;
        ctx.beginPath(); ctx.moveTo(wipeX, 0); ctx.lineTo(wipeX, h); ctx.stroke();

        // Live VFX Node-Graph Overlay along bottom (responsive width, clear of mobile corner chips!)
        const narrow = metrics.stageCssW < 520;
        const nodes = narrow ? ['3D_BUF', 'CHROME', 'ASCII', 'CRT'] : ['3D_G_BUF', 'CHROME', 'SOBEL_ASCII', 'PRISM_CRT'];
        const ny = h - (narrow ? 44 : 40) * dpr;
        const spanW = w * 0.74;
        const nGap = spanW / (nodes.length - 1);
        const nw = Math.min(78 * dpr, nGap * 0.86);
        const nh = (narrow ? 18 : 22) * dpr;
        ctx.strokeStyle = '#c6ff00';
        ctx.lineWidth = 2 * dpr;
        ctx.beginPath(); ctx.moveTo(w * 0.13, ny); ctx.lineTo(w * 0.87, ny); ctx.stroke();
        ctx.font = `800 ${Math.round((narrow ? 7.2 : 8.2) * dpr)}px monospace`;
        ctx.textAlign = 'center';
        nodes.forEach((lbl, ni) => {
          const nx = w * 0.13 + ni * nGap;
          ctx.fillStyle = '#070b1a';
          ctx.fillRect(nx - nw / 2, ny - nh / 2, nw, nh);
          ctx.strokeStyle = ni === 2 ? '#c6ff00' : '#00f0ff';
          ctx.strokeRect(nx - nw / 2, ny - nh / 2, nw, nh);
          ctx.fillStyle = '#eef7ff';
          ctx.fillText(lbl, nx, ny + 3 * dpr);
        });
        ctx.textAlign = 'left';
      }
    } else if (phaseIdx === 1) {
      // PHASE 02: Exploding 4-Plane Blender 5.3 AOV Stack with Neon Corner Registration Threads!
      const spread = (0.36 + localP * 0.92 + state.boost * 0.45) * rad * 0.48;
      const layers = [
        { name: '01 BASE TONE', col: '#00f0ff', bg: 'rgba(0, 240, 255, 0.14)' },
        { name: '02 3D NORMALS', col: '#ff2cf5', bg: 'rgba(255, 44, 245, 0.16)' },
        { name: '03 DEPTH Z-BUF', col: '#c6ff00', bg: 'rgba(198, 255, 0, 0.14)' },
        { name: '04 COMPOSITE VFX', col: '#ff2d20', bg: 'rgba(255, 45, 32, 0.16)' },
      ];
      const pw = rad * 1.48;
      const ph = rad * 0.96;
      // Registration corner threads linking plane 0 to plane 3
      const off0 = -1.5 * spread;
      const off3 = 1.5 * spread;
      ctx.strokeStyle = 'rgba(198, 255, 0, 0.45)';
      ctx.setLineDash([5 * dpr, 5 * dpr]);
      ctx.lineWidth = 1.3 * dpr;
      for (const [sx, sy] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
        const xA = cx + off0 * 0.95 + sx * pw + sy * ph * 0.35;
        const yA = cy - off0 * 0.42 - sx * pw * 0.22 + sy * ph * 0.85;
        const xB = cx + off3 * 0.95 + sx * pw + sy * ph * 0.35;
        const yB = cy - off3 * 0.42 - sx * pw * 0.22 + sy * ph * 0.85;
        ctx.beginPath(); ctx.moveTo(xA, yA); ctx.lineTo(xB, yB); ctx.stroke();
      }
      ctx.setLineDash([]);
      layers.forEach((L, idx) => {
        const off = (idx - 1.5) * spread;
        ctx.save();
        ctx.translate(cx + off * 0.95, cy - off * 0.42);
        ctx.transform(1, -0.22, 0.35, 0.85, 0, 0);
        ctx.fillStyle = L.bg;
        ctx.fillRect(-pw / 2, -ph / 2, pw, ph);
        ctx.strokeStyle = L.col;
        ctx.lineWidth = 2.2 * dpr;
        ctx.strokeRect(-pw / 2, -ph / 2, pw, ph);
        const og = ctx.createRadialGradient(-pw * 0.08, -ph * 0.08, 4, 0, 0, ph * 0.36);
        og.addColorStop(0, '#ffffff');
        og.addColorStop(0.55, L.col);
        og.addColorStop(1, 'rgba(5, 7, 18, 0.2)');
        ctx.fillStyle = og;
        ctx.beginPath(); ctx.arc(0, 0, ph * 0.33, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 ${Math.round(10.5 * dpr)}px monospace`;
        ctx.fillText(L.name, -pw / 2 + 10 * dpr, -ph / 2 + 18 * dpr);
        ctx.restore();
      });
    } else if (phaseIdx === 3) {
      // PHASE 04: Filled Translucent Iridescent Verlet Cloth Quads + 18-Bone Rig + Motion Arcs + Mocap Curve!
      stepCloth(t, state.smoothVel * 2.2 + state.ptrX * 0.45);
      const sway = Math.sin(t * 2.8 + p * 12) * rad * 0.14;
      const bounce = Math.abs(Math.sin(t * 5.6)) * rad * 0.08;
      const topX = cx + sway;
      const topY = cy - rad * 0.72 - bounce;
      const cw = rad * 1.0;
      const ch = rad * 1.18;
      // Filled translucent Verlet cloth quads
      for (let j = 0; j < clothH - 1; j++) {
        for (let i = 0; i < clothW - 1; i++) {
          const p00 = clothPts[j * clothW + i];
          const p10 = clothPts[j * clothW + i + 1];
          const p11 = clothPts[(j + 1) * clothW + i + 1];
          const p01 = clothPts[(j + 1) * clothW + i];
          const sx = (pt) => topX - cw * 0.56 + pt.x * cw;
          const sy = (pt) => topY + rad * 0.22 + pt.y * ch;
          ctx.fillStyle = (i + j) % 2 === 0 ? 'rgba(255, 44, 245, 0.22)' : 'rgba(0, 240, 255, 0.16)';
          ctx.strokeStyle = 'rgba(255, 44, 245, 0.78)';
          ctx.lineWidth = 1.2 * dpr;
          ctx.beginPath();
          ctx.moveTo(sx(p00), sy(p00)); ctx.lineTo(sx(p10), sy(p10));
          ctx.lineTo(sx(p11), sy(p11)); ctx.lineTo(sx(p01), sy(p01));
          ctx.closePath(); ctx.fill(); ctx.stroke();
        }
      }
      const swing = Math.sin(t * 3.8 + p * 14);
      const J = [
        [topX, topY], [topX, topY + rad * 0.26], [topX - rad * 0.28, topY + rad * 0.3], [topX + rad * 0.28, topY + rad * 0.24],
        [topX - rad * 0.48, topY + rad * (0.62 + swing * 0.12)], [topX + rad * 0.62, topY + rad * (-0.08 - swing * 0.18)],
        [topX - rad * 0.36, topY + rad * (0.98 + swing * 0.18)], [topX + rad * 0.85, topY + rad * (-0.36 - swing * 0.24)],
        [topX, topY + rad * 0.82], [topX - rad * (0.24 - swing * 0.14), topY + rad * 1.25], [topX + rad * (0.26 + swing * 0.14), topY + rad * 1.22],
        [topX - rad * (0.34 - swing * 0.22), topY + rad * 1.65], [topX + rad * (0.38 + swing * 0.22), topY + rad * 1.62],
      ];
      const B = [[0,1],[1,2],[1,3],[2,4],[4,6],[3,5],[5,7],[1,8],[8,9],[9,11],[8,10],[10,12]];
      ctx.lineCap = 'round';
      ctx.strokeStyle = '#eef7ff'; ctx.lineWidth = 5 * dpr;
      ctx.beginPath(); for (const [a, b] of B) { ctx.moveTo(J[a][0], J[a][1]); ctx.lineTo(J[b][0], J[b][1]); } ctx.stroke();
      ctx.strokeStyle = '#00f0ff'; ctx.lineWidth = 2.2 * dpr;
      ctx.beginPath(); for (const [a, b] of B) { ctx.moveTo(J[a][0], J[a][1]); ctx.lineTo(J[b][0], J[b][1]); } ctx.stroke();
      for (const [jx, jy] of J) {
        ctx.fillStyle = '#060812'; ctx.beginPath(); ctx.arc(jx, jy, 5.5 * dpr, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#c6ff00'; ctx.beginPath(); ctx.arc(jx, jy, 3.6 * dpr, 0, Math.PI * 2); ctx.fill();
      }
      // C2 motion arc + spacing ticks
      ctx.strokeStyle = 'rgba(198, 255, 0, 0.9)'; ctx.lineWidth = 2.2 * dpr;
      ctx.beginPath(); ctx.arc(J[3][0], J[3][1], rad * 0.64, -1.5, 0.35 + swing * 0.4); ctx.stroke();
      for (let tk = 0; tk < 7; tk++) {
        const a = -1.5 + (tk / 6) * (1.85 + swing * 0.4);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(J[3][0] + Math.cos(a) * rad * 0.64 - 2 * dpr, J[3][1] + Math.sin(a) * rad * 0.64 - 2 * dpr, 4 * dpr, 4 * dpr);
      }
    } else {
      // PHASE 05: Multi-Band Spectrum with Falling White Peak Caps + 3-Track NLE + Timecode + C2PA Banner
      const narrow = metrics.stageCssW < 520;
      const bars = narrow ? 28 : 36;
      const bw = (w * 0.84) / bars;
      const specBaseY = h * 0.54;
      const specMaxH = h * (narrow ? 0.28 : 0.34);
      for (let i = 0; i < bars; i++) {
        const amp = 0.16 + 0.78 * Math.abs(Math.sin(t * 4.5 + i * 0.42 + p * 10)) * Math.sin((i / (bars - 1)) * Math.PI);
        specPeaks[i] = Math.max(amp, specPeaks[i] - 0.012);
        const bh = amp * specMaxH;
        const ph = specPeaks[i] * specMaxH;
        const bx = w * 0.08 + i * bw;
        ctx.fillStyle = amp > 0.72 ? '#ff2d20' : amp > 0.48 ? '#ff2cf5' : i % 2 === 0 ? '#00f0ff' : '#c6ff00';
        ctx.fillRect(bx, specBaseY - bh, bw * 0.72, bh);
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(bx, specBaseY - ph - 3 * dpr, bw * 0.72, 2.5 * dpr);
      }
      const trackCols = ['#00f0ff', '#ff2cf5', '#c6ff00'];
      const trackLbls = narrow
        ? ['V1 // 3D + AOV', 'FX // GPU VFX', 'A1 // DSP + VAULT']
        : ['V1 // 3D + BLENDER AOV', 'FX // GPU SHADER GRAPH', 'A1 // DSP SYNTH + VAULT'];
      const trTop = h * 0.59;
      const trStep = h * 0.082;
      const trH = h * 0.064;
      const clipW = w * (narrow ? 0.44 : 0.38);
      ctx.font = `800 ${Math.round((narrow ? 7.6 : 9) * dpr)}px monospace`;
      for (let tr = 0; tr < 3; tr++) {
        const ty = trTop + tr * trStep;
        ctx.fillStyle = 'rgba(14, 22, 46, 0.92)';
        ctx.fillRect(w * 0.08, ty, w * 0.84, trH);
        const maxSlide = w * 0.84 - clipW;
        const cx0 = w * 0.08 + ((tr * 68 + t * 36) % Math.max(10, maxSlide));
        ctx.fillStyle = trackCols[tr];
        ctx.fillRect(cx0, ty + 1.5 * dpr, clipW, trH - 3 * dpr);
        ctx.save();
        ctx.beginPath();
        ctx.rect(cx0, ty, clipW, trH);
        ctx.clip();
        ctx.fillStyle = '#060812';
        ctx.fillText(trackLbls[tr], cx0 + 6 * dpr, ty + trH * 0.72);
        ctx.restore();
      }
      const phX = w * (0.1 + 0.8 * ((localP + t * 0.18) % 1));
      ctx.strokeStyle = '#ff2d20'; ctx.lineWidth = 2.4 * dpr;
      ctx.beginPath(); ctx.moveTo(phX, h * 0.14); ctx.lineTo(phX, trTop + trStep * 2 + trH + 4 * dpr); ctx.stroke();

      // Cleanly centered C2PA / Timecode banner well clear of the 4 corner AOV chips on both mobile & desktop
      const fNum = String(Math.floor((t * 60) % 60)).padStart(2, '0');
      const line1 = narrow ? `00:03:14:${fNum} // 60FPS // C2PA` : `00:03:14:${fNum} // 60FPS // C2PA SEAL`;
      const line2 = narrow ? '0 AI PIXELS // SHA-256 OK' : '0 AI PIXELS // SHA-256 VERIFIED';
      const fSize = Math.round((narrow ? 7.8 : 10) * dpr);
      ctx.font = `800 ${fSize}px monospace`;
      const boxW = Math.min(w * 0.82, Math.max(ctx.measureText(line1).width, ctx.measureText(line2).width) + 20 * dpr);
      const boxH = (narrow ? 30 : 38) * dpr;
      const boxX = (w - boxW) * 0.5;
      const boxY = narrow ? h * 0.175 : h * 0.11;
      ctx.fillStyle = 'rgba(6, 9, 22, 0.94)';
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = '#c6ff00'; ctx.lineWidth = 1.8 * dpr;
      ctx.strokeRect(boxX, boxY, boxW, boxH);
      ctx.textAlign = 'center';
      ctx.fillStyle = '#c6ff00';
      ctx.fillText(line1, w * 0.5, boxY + boxH * 0.42);
      ctx.fillStyle = '#eef6ff';
      ctx.fillText(line2, w * 0.5, boxY + boxH * 0.82);
      ctx.textAlign = 'left';
    }

    // Interactive sparks
    for (let i = state.sparks.length - 1; i >= 0; i--) {
      const sp = state.sparks[i];
      sp.x += sp.vx; sp.y += sp.vy; sp.life -= 0.036;
      if (sp.life <= 0) { state.sparks.splice(i, 1); continue; }
      ctx.fillStyle = sp.col; ctx.globalAlpha = sp.life;
      ctx.fillRect(sp.x * w - 3 * dpr, sp.y * h - 3 * dpr, 6 * dpr, 6 * dpr);
      ctx.globalAlpha = 1;
    }

    if (metrics.stageCssW >= 520) {
      const badgeTxt = `${PHASES[phaseIdx].code} [${Math.round(p * 100)}%]`;
      ctx.font = `800 ${Math.round(10 * dpr)}px monospace`;
      const bw = Math.min(w * 0.52, ctx.measureText(badgeTxt).width + 20 * dpr);
      const bx = (w - bw) * 0.5;
      ctx.fillStyle = 'rgba(5, 8, 18, 0.88)';
      ctx.fillRect(bx, 10 * dpr, bw, 22 * dpr);
      ctx.strokeStyle = 'rgba(0, 240, 255, 0.72)';
      ctx.lineWidth = Math.max(1, dpr);
      ctx.strokeRect(bx, 10 * dpr, bw, 22 * dpr);
      ctx.fillStyle = '#00f0ff';
      ctx.fillText(badgeTxt, bx + 10 * dpr, 24.5 * dpr);
    }
  }

  if (stageCanvas) stageCanvas.addEventListener('pointerdown', () => { spawnSparks(28); playChirp(820, 1420, 0.05); });
  if (stageScrub) {
    stageScrub.addEventListener('input', () => {
      state.manualStage = true;
      state.manualScrollY = window.scrollY || 0;
      state.stageP = clamp(Number(stageScrub.value) / 1000, 0, 1);
    });
  }
  phaseCards.forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.getAttribute('data-phase-idx')) || 0;
      state.manualStage = true;
      state.manualScrollY = window.scrollY || 0;
      state.stageP = (idx + 0.48) / 5;
      if (stageScrub) stageScrub.value = String(Math.round(state.stageP * 1000));
      playChirp(520 + idx * 140, 920 + idx * 140, 0.06);
      spawnSparks(18);
    });
  });

  // ---------------- Conveyor Prev/Next Controls
  $$('[data-conveyor-step]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const dir = Number(btn.getAttribute('data-conveyor-step')) || 1;
      playChirp(dir > 0 ? 640 : 480, dir > 0 ? 960 : 320, 0.05);
      if (conveyorViewport && metrics.vw <= 980) {
        conveyorViewport.scrollBy({ left: dir * Math.round(metrics.vw * 0.8), behavior: 'smooth' });
      } else {
        window.scrollBy({ top: dir * 320 });
      }
    });
  });

  // ---------------- VFX Mode Deck & REDLINE Boost
  const vfxButtons = $$('[data-vfx-mode]');
  const VFX_CLASSES = ['', 'vfx-prism', 'vfx-ascii', 'vfx-crt', 'vfx-impact', 'vfx-shatter'];
  function setVfxMode(m) {
    state.vfxMode = clamp(m | 0, 0, 5);
    VFX_CLASSES.forEach((c) => { if (c) document.body.classList.remove(c); });
    if (VFX_CLASSES[state.vfxMode]) document.body.classList.add(VFX_CLASSES[state.vfxMode]);
    vfxButtons.forEach((b) => b.setAttribute('aria-pressed', String(Number(b.getAttribute('data-vfx-mode')) === state.vfxMode)));
    if (gpu()) gpu().setMode(state.vfxMode);
  }
  vfxButtons.forEach((b) => b.addEventListener('click', () => {
    const m = Number(b.getAttribute('data-vfx-mode')) || 0;
    setVfxMode(m);
    playChirp(420 + m * 120, 1100 + m * 90, 0.07, 'square', 0.035);
    spawnSparks(22);
  }));

  const chaosSlider = $('[data-chaos-slider]');
  const chaosVal = $('[data-chaos-val]');
  if (chaosSlider) {
    chaosSlider.addEventListener('input', () => {
      state.chaos = clamp(Number(chaosSlider.value) / 100, 0, 1);
      if (chaosVal) chaosVal.textContent = `${Math.round(state.chaos * 100)}%`;
      if (gpu()) gpu().setChaos(state.chaos);
    });
  }

  const redlineBtn = $('[data-redline-btn]');
  const setHold = (on) => {
    const next = !!on;
    if (next === state.holdingBoost) return;
    state.holdingBoost = next;
    if (redlineBtn) redlineBtn.classList.toggle('holding', next);
    document.body.classList.toggle('redline-on', next);
    setBoostAudio(next);
    if (next) spawnSparks(36);
  };
  if (redlineBtn) {
    redlineBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); setHold(true); });
    window.addEventListener('pointerup', () => setHold(false));
    window.addEventListener('pointercancel', () => setHold(false));
    redlineBtn.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') setHold(true); });
    redlineBtn.addEventListener('keyup', () => setHold(false));
  }

  // ---------------- Live Agent MCP Simulator + WebCrypto SHA-256
  const promptForm = $('[data-prompt-form]');
  const promptInput = $('[data-prompt-input]');
  const termOut = $('[data-term-out]');
  const receiptHash = $('[data-sim-hash]');

  async function sha256Short(str) {
    try {
      if (crypto && crypto.subtle) {
        const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
        return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('').slice(0, 16).toUpperCase();
      }
    } catch { /* fallback */ }
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) h = Math.imul(h ^ str.charCodeAt(i), 16777619);
    return (h >>> 0).toString(16).padStart(8, '0').toUpperCase() + 'A4F09C12';
  }

  async function runAgentSim(brief, { mutateShader = true } = {}) {
    const clean = (brief || 'Build a rotating chrome 3D scene with live VFX and synth score').trim();
    const low = clean.toLowerCase();
    const calls = [{ tool: 'sakugra_viewer', args: { action: 'open', sessionId: 'thread-live-01' } }];
    let mode = 0;
    if (/blender|blend|aov|cycles|eevee/.test(low)) {
      calls.push({ tool: 'sakugra_blender', args: { action: 'inspect_scene', blendPath: './shot_04.blend' } });
      calls.push({ tool: 'sakugra_blender', args: { action: 'stylize_aovs', characterOnly: true, vfx: ['ascii_c11', 'minidv_2000s'] } });
      mode = 2;
    } else if (/mocap|hand|cloth|rig|sprite|lip/.test(low)) {
      calls.push({ tool: 'sakugra_import', args: { kind: 'mocap', path: './hand_take.json', clothSim: 'verlet_6x7' } });
      calls.push({ tool: 'sakugra_rig', args: { action: 'pose_and_export', angles: 8, lipSyncWav: './voice.wav' } });
      mode = 1;
    } else if (/vfx|ascii|crt|impact|shatter|glitch|midnight|highway|short/.test(low)) {
      calls.push({ tool: 'sakugra_scene', args: { action: 'create', aspect: '9:16', fps: 60, brief: clean.slice(0, 48) } });
      calls.push({ tool: 'sakugra_vfx', args: { passes: ['minidv_2000s', 'cel_lightning', 'sakuga_impact_frame'], streamPassPeels: true } });
      mode = 4;
    } else if (/audio|synth|beat|bpm|music|sound|score/.test(low)) {
      calls.push({ tool: 'sakugra_audio', args: { action: 'compose', bpm: 133, brief: clean.slice(0, 48), gate9SightPlate: true } });
      calls.push({ tool: 'sakugra_render', args: { mode: 'microburst', frames: 12, fps: 60 } });
      mode = 3;
    } else {
      calls.push({ tool: 'sakugra_scene', args: { action: 'create', primitives: ['torus', 'sphere', 'groundGrid'], fps: 60 } });
      calls.push({ tool: 'sakugra_eval', args: { script: 'buildFrame(t) -> 60fps deterministic C2 orbit + camera rack' } });
      calls.push({ tool: 'sakugra_inspect', args: { checkNegativeSpace: true, checkFraming: true } });
      mode = 0;
    }
    calls.push({ tool: 'sakugra_export', args: { format: 'mp4', c2pa: true, ai_generated_pixels: 0 } });

    const digest = await sha256Short(`${clean}|${JSON.stringify(calls)}`);
    if (mutateShader) {
      setVfxMode(mode);
      spawnSparks(24);
    }
    if (termOut) {
      termOut.textContent = [
        `> USER BRIEF: "${clean}"`,
        `> ROUTING LIVE MCP CALLS -> isolated thread tab [thread-live-01]`,
        '',
        ...calls.map((c, idx) => `[0${idx + 1}] ${c.tool}(${JSON.stringify(c.args)})`),
        '',
        `✓ DONE // 60FPS DETERMINISTIC // AI_GENERATED_PIXELS: 0 // SHA-256: ${digest}`,
      ].join('\n');
    }
    if (receiptHash) receiptHash.textContent = `SHA-256: ${digest} // 0 AI PIXELS`;
  }

  $$('[data-prompt-pill]').forEach((p) => {
    p.addEventListener('click', () => {
      const txt = p.getAttribute('data-prompt-pill') || p.textContent || '';
      if (promptInput) promptInput.value = txt;
      playChirp(680, 1240, 0.06);
      runAgentSim(txt, { mutateShader: true });
    });
  });
  if (promptForm) {
    promptForm.addEventListener('submit', (e) => {
      e.preventDefault();
      playChirp(740, 1380, 0.07);
      runAgentSim(promptInput ? promptInput.value : '', { mutateShader: true });
    });
  }
  runAgentSim('Cut a 9:16 midnight highway short with live GPU VFX + 133 BPM synth', { mutateShader: false });

  // ---------------- Proof Wall Lightbox Modal
  const proofDlg = $('[data-proof-dlg]');
  const proofDlgImg = $('[data-proof-dlg-img]');
  const proofDlgTitle = $('[data-proof-dlg-title]');
  const proofDlgJson = $('[data-proof-dlg-json]');
  const proofDlgClose = $('[data-proof-dlg-close]');

  $$('[data-proof-item]').forEach((item) => {
    item.addEventListener('click', async () => {
      if (!proofDlg || typeof proofDlg.showModal !== 'function') return;
      playChirp(580, 1080, 0.05);
      const img = item.querySelector('img');
      const title = item.getAttribute('data-proof-title') || 'Sakugra Deterministic Proof';
      const pipe = item.getAttribute('data-proof-pipe') || 'sakugra_scene -> sakugra_vfx -> sakugra_export';
      const src = img ? img.getAttribute('src') || '' : '';
      const hash = await sha256Short(`${title}|${src}|${pipe}`);
      if (proofDlgTitle) proofDlgTitle.textContent = title;
      if (proofDlgImg) { proofDlgImg.src = src; proofDlgImg.alt = title; }
      if (proofDlgJson) {
        proofDlgJson.textContent = JSON.stringify({
          engine: 'Sakugra Atelier v4 (GPLv3)',
          plate: title,
          asset: src,
          pipeline: pipe,
          ai_generated_pixels: 0,
          ai_generated_samples: 0,
          reproducible: true,
          receipt_sha256: hash,
        }, null, 2);
      }
      proofDlg.showModal();
    });
  });
  if (proofDlgClose && proofDlg) proofDlgClose.addEventListener('click', () => { playChirp(520, 320, 0.04); proofDlg.close(); });

  // ---------------- Install Config Tabs & Copy
  const tabBtns = $$('[data-install-tab]');
  const tabPanels = $$('[data-install-panel]');
  tabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.getAttribute('data-install-tab');
      playChirp(620, 920, 0.04);
      tabBtns.forEach((b) => {
        const on = b === btn;
        b.setAttribute('aria-selected', String(on));
        b.setAttribute('aria-pressed', String(on));
      });
      tabPanels.forEach((p) => { p.hidden = p.getAttribute('data-install-panel') !== id; });
    });
  });
  $$('[data-copy-btn]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const panel = btn.closest('[data-install-panel]');
      const code = panel && panel.querySelector('pre');
      if (!code) return;
      try {
        await navigator.clipboard.writeText(code.textContent.trim());
        playChirp(880, 1520, 0.08);
        const prev = btn.textContent;
        btn.textContent = 'COPIED // READY';
        setTimeout(() => { btn.textContent = prev; }, 1600);
      } catch {
        btn.textContent = 'SELECT & COPY ABOVE';
      }
    });
  });

  // ---------------- Zero-Reflow Master 60fps Animation Loop (Auto-Pauses on Hidden Tab)
  window.addEventListener('scroll', () => {
    if (state.manualStage && Math.abs((window.scrollY || 0) - state.manualScrollY) > 14) {
      state.manualStage = false;
    }
  }, { passive: true });
  let lastY = window.scrollY || 0;
  let marqX = 0;
  let raf = 0;
  let fpsCount = 0;
  let fpsLast = performance.now();
  let msAccum = 0;

  function tick(now) {
    if (document.hidden) { raf = 0; return; }
    const t0 = performance.now();
    const y = window.scrollY || 0;
    state.scrollY = y;
    state.progress = clamp(y / metrics.maxScroll, 0, 1);

    const rawVel = (y - lastY) / Math.max(240, metrics.vh);
    lastY = y;
    state.vel = clamp(rawVel, -0.45, 0.45);
    state.smoothVel += (state.vel - state.smoothVel) * 0.16;
    if (Math.abs(state.smoothVel) < 0.0004) state.smoothVel = 0;

    const targetBoost = state.holdingBoost ? 1 : clamp(Math.abs(state.smoothVel) * 3.8, 0, 0.85);
    state.boost += (targetBoost - state.boost) * 0.14;

    // Deliberate Act 01 (Architectural Hero) -> Act 02 (Live WebGL2 Chrome Theater) scroll reveal!
    const revealStart = Math.max(120, metrics.thresholdTop - metrics.vh * 0.72);
    const revealEnd = Math.max(revealStart + 180, metrics.thresholdTop - metrics.vh * 0.14);
    const chromeReveal = clamp((y - revealStart) / Math.max(1, revealEnd - revealStart), 0, 1);
    docEl.style.setProperty('--chrome-reveal', chromeReveal.toFixed(3));
    document.body.classList.toggle('chrome-stage', chromeReveal > 0.35);

    const g = gpu();
    if (g) {
      g.scroll = state.progress;
      g.vel = state.smoothVel;
      g.boost = state.boost;
      g.ptrX = state.ptrX;
      g.ptrY = state.ptrY;
      g.reveal = chromeReveal;
    } else if (chromeReveal > 0.05) {
      drawBgFallback(now);
    }

    if (!state.chill) {
      const skew = clamp(state.smoothVel * -52, -11, 11);
      const stretch = 1 + Math.min(0.16, Math.abs(state.smoothVel) * 0.65 + state.boost * 0.07);
      const rgb = Math.min(9, Math.abs(state.smoothVel) * 28 + state.boost * 5.5);
      docEl.style.setProperty('--scroll-skew', `${skew.toFixed(2)}deg`);
      docEl.style.setProperty('--scroll-stretch', stretch.toFixed(3));
      docEl.style.setProperty('--rgb-split', `${rgb.toFixed(1)}px`);

      if (heroWin && heroDragHandle && metrics.vw > 980) {
        const rx = (-state.ptrY * 6.5 + state.smoothVel * 12).toFixed(2);
        const ry = (state.ptrX * 8.5).toFixed(2);
        heroWin.style.transform = `translate3d(${state.dragX}px,${state.dragY}px,0) rotateX(${rx}deg) rotateY(${ry}deg)`;
      }

      marqX = (marqX + 0.62 + Math.abs(state.smoothVel) * 34 + state.boost * 6) % 50;
      if (ribbonA) ribbonA.style.transform = `translate3d(${-marqX}%,0,0)`;
      if (ribbonB) ribbonB.style.transform = `translate3d(${marqX - 50}%,0,0)`;
    }

    // Analog SVG Tachometer Needle + Digital RPM + Gear + Side HUD Rails
    const targetRpm = Math.round(900 + Math.abs(state.smoothVel) * 34000 + state.boost * 6400 + state.progress * 1800);
    state.rpm += (clamp(targetRpm, 850, 9999) - state.rpm) * 0.22;
    state.gear = Math.min(6, Math.max(1, Math.floor(state.progress * 6) + 1));
    const ZONES = ['HERO // CHROME', 'TUNNEL // 5-STAGE', '6 ENGINES // DECK', 'BREAK ENGINE // LAB', 'PROOFS // 0 AI', 'INSTALL // GPLV3'];
    if (rpmNum) rpmNum.textContent = String(Math.round(state.rpm)).padStart(4, '0');
    if (rpmGear) rpmGear.textContent = String(state.gear);
    if (rpmMod) rpmMod.textContent = ZONES[state.gear - 1];
    if (rpmFill) rpmFill.style.width = `${(state.progress * 100).toFixed(1)}%`;
    if (rpmNeedle) {
      const deg = -120 + (state.rpm / 9999) * 240;
      rpmNeedle.style.transform = `rotate(${deg.toFixed(1)}deg)`;
    }
    const lit = Math.round((state.rpm / 9500) * rpmLeds.length);
    for (let idx = 0; idx < rpmLeds.length; idx++) {
      rpmLeds[idx].className = idx < lit ? `rpm-led ${idx >= 8 ? 'on-r' : idx >= 6 ? 'on-m' : idx >= 3 ? 'on-c' : 'on-g'}` : 'rpm-led';
    }
    if (railY) railY.textContent = `Y:${String(Math.round(y)).padStart(5, '0')}`;
    if (railPct) railPct.textContent = `${String(Math.round(state.progress * 100)).padStart(3, '0')}%`;
    if (railFill) railFill.style.height = `${(state.progress * 100).toFixed(1)}%`;
    if (railStar && !state.chill) railStar.style.transform = `rotate(${(state.progress * 1440 + now * 0.04).toFixed(1)}deg)`;

    // Zero-reflow scroll-scrubbed 5-Stage Monitor Progress
    if (tunnelRunway && !state.manualStage) {
      state.stageP = clamp((y - metrics.tunnelTop) / metrics.tunnelSpan, 0, 1);
    }
    renderStageMonitor(now);

    // Zero-reflow Horizontal Scroll-Jacked 3D Conveyor (Pure Math, 0 getBoundingClientRect!)
    if (conveyorRunway && conveyorTrack && metrics.vw > 980) {
      const cp = clamp((y - metrics.conveyorTop) / metrics.conveyorSpan, 0, 1);
      const tx = -(cp * metrics.conveyorMaxX);
      conveyorTrack.style.transform = `translate3d(${tx.toFixed(1)}px,0,0)`;
      if (!state.chill) {
        const viewHalf = Math.max(300, metrics.vw * 0.5);
        for (let idx = 0; idx < engineCards.length; idx++) {
          const cardCenter = idx * metrics.conveyorCardW + metrics.conveyorCardW * 0.5 + tx;
          const dist = clamp((cardCenter - viewHalf) / viewHalf, -1, 1);
          const ry = (-dist * 18).toFixed(2);
          const rz = (dist * -2.8 + state.smoothVel * 11).toFixed(2);
          const sc = (1 - Math.abs(dist) * 0.08).toFixed(3);
          engineCards[idx].style.transform = `rotateY(${ry}deg) rotateZ(${rz}deg) scale(${sc})`;
        }
      }
    }

    // Live FPS + JS Frame Budget Telemetry
    fpsCount++;
    msAccum += performance.now() - t0;
    if (now - fpsLast >= 500) {
      state.fps = Math.min(120, Math.round((fpsCount * 1000) / (now - fpsLast)));
      state.frameMs = Math.round((msAccum / Math.max(1, fpsCount)) * 10) / 10;
      if (rpmPerf) rpmPerf.textContent = `${state.fps}FPS · ${state.frameMs.toFixed(1)}MS`;
      fpsCount = 0;
      msAccum = 0;
      fpsLast = now;
    }

    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !raf) {
      fpsLast = performance.now();
      raf = requestAnimationFrame(tick);
    }
  });

  window.__sakugraSite = {
    getState: () => ({ ...state }),
    getMetrics: () => ({ ...metrics }),
    setVfxMode,
    setStageProgress: (p) => { state.manualStage = true; state.manualScrollY = window.scrollY || 0; state.stageP = clamp(p, 0, 1); },
    setChill,
  };
})();
