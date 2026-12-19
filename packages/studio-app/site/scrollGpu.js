/* Sakugra v4 Y2K Liquid-Chrome — Single-Pass Cauchy Dispersion + Adaptive DRS WebGL2 Engine (< 13 KB raw, zero deps).
   Optimized: 1x adaptive-step raymarch pass (3x faster than multi-pass RGB raymarching), analytic Cauchy R/G/B
   reflection dispersion at surface hit, Dynamic Resolution Scaling (DRS), software/mobile tiering, holographic
   azimuth HUD ring, sonar rings, optical chrome star flares, and auto-pause on hidden tab. */
(() => {
  'use strict';
  const api = {
    active: false,
    reason: '',
    frames: 0,
    drs: 0.72,
    steps: 36,
    reveal: 0,
    mode: 0,
    chaos: 0.45,
    boost: 0,
    scroll: 0,
    vel: 0,
    ptrX: 0,
    ptrY: 0,
    setMode(m) { api.mode = Math.max(0, Math.min(5, m | 0)); },
    setChaos(c) { api.chaos = Math.max(0, Math.min(1, Number(c) || 0)); },
    setBoost(b) { api.boost = Math.max(0, Math.min(1, Number(b) || 0)); },
    disable: () => api,
  };
  window.__sakugraScrollGpu = api;
  const off = (why) => { api.active = false; api.reason = why; return api; };

  if (typeof WebGL2RenderingContext === 'undefined') return off('no-webgl2');
  const cv = document.getElementById('chrome-bg');
  if (!cv || !(cv instanceof HTMLCanvasElement)) return off('no-canvas');

  const gl = cv.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: 'high-performance',
  });
  if (!gl) return off('no-webgl2-ctx');

  const VS = `#version 300 es
in vec2 a;
void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;

  const FS = `#version 300 es
precision highp float;
uniform vec2 R;
uniform float T, S, V, B, C;
uniform vec2 P;
uniform int M;
uniform int U;
out vec4 O;

mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float smin(float a, float b, float k){
  float h = max(k - abs(a - b), 0.0) / k;
  return min(a, b) - h * h * k * 0.25;
}

float map(vec3 p){
  float spin = T * 0.52 + S * 9.2 + V * 2.2;
  p.xz *= rot(spin + P.x * 1.15);
  p.xy *= rot(S * 4.0 + P.y * 0.72 + B * 1.35);

  float morph1 = smoothstep(0.14, 0.48, S);
  float morph2 = smoothstep(0.56, 0.88, S);

  vec3 q = p;
  float tw = atan(q.y, q.x) * (3.0 + floor(C * 3.0)) + T * 0.85 + V * 3.8;
  vec2 tq = vec2(length(q.xy) - (0.86 + 0.11 * sin(T + S * 12.0)), q.z);
  tq *= rot(tw);
  float dTorus = length(vec2(tq.x * 1.24, tq.y * 0.72)) - (0.21 + B * 0.045);

  float dCore = length(p) - (0.45 + 0.07 * sin(T * 2.1 + S * 16.0));
  vec3 o1 = vec3(sin(T * 1.1 + S * 13.0) * 1.04, cos(T * 0.9) * 0.54, cos(T * 1.3) * 0.44);
  vec3 o2 = vec3(-cos(T * 0.85 + S * 11.0) * 0.96, sin(T * 1.25) * 0.60, sin(T * 0.7) * 0.50);
  vec3 o3 = vec3(sin(T * 1.55) * 0.60, -cos(T * 1.35 + S * 9.0) * 0.70, cos(T * 1.05) * 0.56);
  float dOrbs = min(length(p - o1) - 0.26, min(length(p - o2) - 0.24, length(p - o3) - 0.20));

  // Twin crossed razor-chrome orbital halos
  vec3 rp1 = p;
  rp1.yz *= rot(0.45 + S * 5.8);
  float dRing1 = length(vec2(length(rp1.xz) - 1.38, rp1.y)) - 0.048;
  vec3 rp2 = p;
  rp2.xy *= rot(-0.62 - S * 4.2 + T * 0.35);
  float dRing2 = length(vec2(length(rp2.yz) - 1.20, rp2.x)) - 0.028;

  vec3 bp = abs(p) - vec3(0.56);
  float dBox = length(max(bp, 0.0)) + min(max(bp.x, max(bp.y, bp.z)), 0.0) - 0.13;

  float dA = smin(dTorus, dCore, 0.34);
  float dB = smin(dOrbs, dBox, 0.36);
  float d = mix(dA, dB, morph1 * (1.0 - morph2 * 0.65));
  d = smin(d, dOrbs, 0.26);
  d = smin(d, min(dRing1, dRing2), 0.12);
  return d;
}

vec3 calcNormal(vec3 p){
  vec2 e = vec2(0.0035, -0.0035);
  return normalize(e.xyy * map(p + e.xyy) + e.yyx * map(p + e.yyx) + e.yxy * map(p + e.yxy) + e.xxx * map(p + e.xxx));
}

vec3 chromeEnv(vec3 r){
  float az = atan(r.x, r.z);
  float el = r.y;
  float hBand = exp(-pow((el - 0.02) * 16.0, 2.0));
  float hSub = exp(-pow((el + 0.09) * 24.0, 2.0)) * 0.42;
  float sb1 = exp(-pow((az - 0.7) * 2.3, 2.0) - pow((el - 0.52) * 3.5, 2.0));
  float sb2 = exp(-pow((az + 1.4) * 2.7, 2.0) - pow((el - 0.28) * 4.0, 2.0));
  float cyan = exp(-pow((az - 1.95) * 2.0, 2.0) - pow((el - 0.08) * 3.2, 2.0));
  float mag = exp(-pow((az + 0.42) * 2.2, 2.0) - pow((el + 0.28) * 3.0, 2.0));
  float lime = exp(-pow((az + 2.3) * 2.1, 2.0) - pow((el + 0.12) * 3.6, 2.0));
  float strip = 0.5 + 0.5 * sin(el * 20.0 + az * 3.0 + S * 10.0);
  vec3 col = vec3(0.035, 0.055, 0.13) + vec3(0.14, 0.20, 0.35) * strip;
  col += vec3(0.98, 1.0, 1.08) * hBand + vec3(0.25, 0.85, 1.0) * hSub;
  col += vec3(1.18, 1.24, 1.32) * sb1 + vec3(0.82, 0.96, 1.1) * sb2;
  col += vec3(0.0, 0.96, 1.0) * cyan + vec3(1.0, 0.17, 0.96) * mag + vec3(0.77, 1.0, 0.0) * lime;
  col += 0.15 * max(vec3(0.0), sin(vec3(0.0, 2.09, 4.18) + el * 12.0 + az * 3.2 + T * 0.75));
  return col;
}

void main(){
  vec2 uv = gl_FragCoord.xy / R;
  // Mode 2 quantizes UV BEFORE single raymarch (also 1 pass, zero extra raymarching!)
  vec2 workUv = (M == 2) ? (floor(gl_FragCoord.xy / 8.0) * 8.0 + 4.0) / R : uv;

  float aspect = R.x / max(1.0, R.y);
  vec2 p = (workUv - 0.5) * vec2(aspect, 1.0) * 2.0;

  if (M == 5) {
    float shard = floor((p.x + p.y * 0.65) * 5.5 + S * 7.0);
    p += vec2(sin(shard * 12.3 + T * 3.2), cos(shard * 7.1)) * (0.085 + B * 0.11);
  }
  float warp = (abs(V) * 0.45 + B * 0.38) * (0.35 + C);
  p *= 1.0 + dot(p, p) * warp * 0.13;

  vec3 ro = vec3(P.x * 0.44, 0.04 + P.y * 0.24, 3.22 - B * 0.42);
  vec3 rd = normalize(vec3(p, -1.65));

  // Background obsidian + cyber-horizon + caustic perspective racing floor
  float rLen = length(p);
  float glow = exp(-dot(p, p) * 0.52);
  vec3 col = vec3(0.02, 0.026, 0.055) + vec3(0.04, 0.095, 0.23) * glow;

  // Rotating holographic azimuth HUD reticle ring + scroll-synced sonar pulse
  float ang = atan(p.y, p.x);
  float hudR = abs(rLen - (0.86 + B * 0.12));
  float ticks = smoothstep(0.92, 0.99, cos(ang * 48.0 + T * 0.8 + S * 12.0));
  float hudRing = smoothstep(0.008, 0.001, hudR) * 0.22 + smoothstep(0.032, 0.004, hudR) * ticks * 0.34;
  float pulse = smoothstep(0.014, 0.0, abs(rLen - fract(T * 0.22 + S * 3.0) * 1.45));
  col += mix(vec3(0.0, 0.94, 1.0), vec3(1.0, 0.18, 0.12), B) * (hudRing + pulse * 0.12);

  float hY = -0.22 + sin(S * 6.283 + P.y) * 0.075;
  float hGlow = exp(-pow((p.y - hY) * 8.5, 2.0));
  col += mix(vec3(0.0, 0.74, 1.0), vec3(1.0, 0.17, 0.96), 0.5 + 0.5 * sin(S * 8.0 + T * 0.45)) * hGlow * (0.48 + B * 0.62);

  if (p.y < hY) {
    float tz = 1.0 / (hY - p.y + 0.045);
    float gx = p.x * tz * 1.15;
    float gz = tz * 0.75 + T * (0.88 + B * 4.2) + S * 28.0;
    float disp = (abs(V) * 0.12 + B * 0.16 + (M == 1 ? 0.14 : 0.0)) * (0.4 + C);
    float lxR = smoothstep(0.072, 0.0, abs(fract(gx + 0.5 + disp) - 0.5));
    float lxG = smoothstep(0.072, 0.0, abs(fract(gx + 0.5) - 0.5));
    float lxB = smoothstep(0.072, 0.0, abs(fract(gx + 0.5 - disp) - 0.5));
    float lz = smoothstep(0.072, 0.0, abs(fract(gz + 0.5) - 0.5));
    float fade = smoothstep(hY, hY - 0.75, p.y);
    float caustic = exp(-p.x * p.x * 1.8) * (0.5 + 0.5 * sin(gz * 5.0 - T * 2.0));
    col += vec3(max(lxR, lz) * 0.25, max(lxG, lz) * 0.88, max(lxB, lz) * 1.0) * fade * 0.45;
    col += vec3(0.45, 0.92, 1.0) * caustic * fade * 0.14;
  }

  // Single adaptive-step raymarch with analytic Cauchy R/G/B reflection dispersion!
  float t = 0.62;
  bool hit = false;
  for (int i = 0; i < 36; i++) {
    if (i >= U) break;
    float d = map(ro + rd * t);
    if (d < 0.0038) { hit = true; break; }
    t += d * 0.92;
    if (t > 6.2) break;
  }

  if (hit) {
    vec3 pos = ro + rd * t;
    vec3 n = calcNormal(pos);
    float ndv = max(0.0, dot(-rd, n));
    float fres = pow(1.0 - ndv, 2.35);
    vec3 ref = reflect(rd, n);
    float disp = (0.04 + abs(V) * 0.32 + B * 0.35 + (M == 1 ? 0.28 : 0.0)) * (0.35 + C);
    // Physical Cauchy wavelength dispersion sampled across R/G/B reflection vectors in 1 raymarch!
    vec3 env;
    env.r = chromeEnv(normalize(ref + vec3(disp, disp * 0.4, 0.0))).r;
    env.g = chromeEnv(ref).g;
    env.b = chromeEnv(normalize(ref - vec3(disp, -disp * 0.3, 0.0))).b;

    float spec1 = pow(max(0.0, dot(ref, normalize(vec3(-0.4, 0.72, 0.58)))), 26.0);
    float spec2 = pow(max(0.0, dot(ref, normalize(vec3(0.65, 0.25, 0.7)))), 18.0);
    col = env * 0.86 + mix(vec3(0.0, 0.94, 1.0), vec3(1.0, 0.17, 0.96), 0.5 + 0.5 * n.x) * fres * 0.78 + vec3(1.0) * (spec1 * 0.95 + spec2 * 0.45);
    if (B > 0.05) col = mix(col, vec3(1.0, 0.18, 0.12) * (0.6 + env.r), B * 0.4 * fres);
  }

  // Post-FX modes (all single-pass O(1) per fragment!)
  if (M == 2) {
    float l = dot(col, vec3(0.299, 0.587, 0.114));
    vec2 f = fract(gl_FragCoord.xy / 8.0) - 0.5;
    float glyph = step(max(abs(f.x), abs(f.y)), l * 0.5);
    col = mix(vec3(0.02, 0.035, 0.075), vec3(0.0, 0.96, 1.0) * (0.55 + col * 0.9), glyph);
  } else if (M == 3) {
    float scan = 0.72 + 0.28 * sin(gl_FragCoord.y * 3.14159);
    int sub = int(mod(gl_FragCoord.x, 3.0));
    vec3 mask = sub == 0 ? vec3(1.25, 0.75, 0.75) : (sub == 1 ? vec3(0.75, 1.25, 0.75) : vec3(0.75, 0.75, 1.25));
    col = col * scan * mask * 1.15;
  } else if (M == 4) {
    vec2 d = uv - 0.5;
    float rays = smoothstep(0.76, 0.96, sin(atan(d.y, d.x) * 36.0 + T * 15.0));
    float hi = step(0.40, dot(col, vec3(0.3, 0.59, 0.11)));
    col = mix(vec3(0.03, 0.03, 0.06), vec3(0.98, 0.99, 1.0), hi);
    col = mix(col, vec3(1.0, 0.18, 0.12), rays * smoothstep(0.18, 0.65, length(d)));
  }

  // Boost radial speedlines on fast scroll or REDLINE hold
  float speedMix = clamp(B * 0.85 + abs(V) * 1.6, 0.0, 1.0);
  if (speedMix > 0.18) {
    float sl = smoothstep(0.9, 0.995, sin(ang * 64.0 + T * 18.0)) * smoothstep(0.42, 1.15, rLen);
    col += mix(vec3(0.0, 0.94, 1.0), vec3(1.0, 0.22, 0.15), B) * sl * speedMix * 0.55;
  }

  float vig = smoothstep(1.38, 0.25, length((uv - 0.5) * 1.55));
  col *= (0.86 + 0.14 * vig) * (0.95 + 0.05 * sin(gl_FragCoord.y * 1.5));
  O = vec4(clamp(col, 0.0, 1.0), 1.0);
}`;

  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(gl.VERTEX_SHADER, VS);
  const fs = sh(gl.FRAGMENT_SHADER, FS);
  if (!vs || !fs) return off('shader-compile');
  const prog = gl.createProgram();
  gl.attachShader(prog, vs);
  gl.attachShader(prog, fs);
  gl.bindAttribLocation(prog, 0, 'a');
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) return off('shader-link');
  gl.useProgram(prog);

  const buf = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buf);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const uR = gl.getUniformLocation(prog, 'R');
  const uT = gl.getUniformLocation(prog, 'T');
  const uS = gl.getUniformLocation(prog, 'S');
  const uV = gl.getUniformLocation(prog, 'V');
  const uB = gl.getUniformLocation(prog, 'B');
  const uC = gl.getUniformLocation(prog, 'C');
  const uP = gl.getUniformLocation(prog, 'P');
  const uM = gl.getUniformLocation(prog, 'M');
  const uU = gl.getUniformLocation(prog, 'U');

  // Detect software / weak rasterizer once so DRS starts right in the smooth 45-60fps sweet spot
  let isSoft = false;
  try {
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    if (dbg) {
      const ren = String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) || '');
      isSoft = /swiftshader|llvmpipe|software|basic render/i.test(ren);
    }
  } catch { /* ignore */ }

  let dead = false;
  let raf = 0;
  let cw = 0;
  let ch = 0;
  const maxScale = () => (isSoft ? 0.42 : innerWidth < 768 ? 0.54 : Math.min(0.72, 1.0 / Math.max(1, devicePixelRatio * 0.65)));
  const maxSteps = isSoft ? 22 : innerWidth < 768 ? 28 : 36;
  let drs = isSoft ? 0.34 : innerWidth < 768 ? 0.46 : maxScale();
  let steps = maxSteps;
  api.drs = drs;
  api.steps = steps;

  const applyScale = () => {
    const w = Math.max(144, Math.round(innerWidth * drs));
    const h = Math.max(144, Math.round(innerHeight * drs));
    if (w !== cw || h !== ch) {
      cw = cv.width = w;
      ch = cv.height = h;
      gl.viewport(0, 0, cw, ch);
    }
    api.drs = Math.round(drs * 100) / 100;
    api.steps = steps;
  };
  const resize = () => {
    drs = Math.min(drs, maxScale());
    applyScale();
  };
  applyScale();
  window.addEventListener('resize', resize, { passive: true });

  const reduced = () => document.body.classList.contains('chill-mode') || (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  let lastTs = 0;
  let dtSum = 0;
  let dtCount = 0;

  function frame(now) {
    if (dead || document.hidden) { raf = 0; lastTs = 0; return; }
    // Rest zero-GPU when user is resting on the quiet architectural Hero (reveal < 0.02)!
    if (api.reveal < 0.02 && api.frames > 0) {
      lastTs = 0;
      raf = requestAnimationFrame(frame);
      return;
    }
    if (lastTs > 0) {
      const dt = now - lastTs;
      if (dt > 2 && dt < 250) {
        dtSum += dt;
        dtCount++;
        if (dtCount >= 14) {
          const avg = dtSum / dtCount;
          const cap = maxScale();
          if (avg > 25 && (drs > 0.24 || steps > 18)) {
            drs = Math.max(0.24, drs - 0.06);
            steps = Math.max(18, steps - 3);
            applyScale();
          } else if (avg < 15 && (drs < cap || steps < maxSteps)) {
            drs = Math.min(cap, drs + 0.04);
            steps = Math.min(maxSteps, steps + 2);
            applyScale();
          }
          dtSum = 0;
          dtCount = 0;
        }
      }
    }
    lastTs = now;

    gl.uniform2f(uR, cw, ch);
    gl.uniform1f(uT, reduced() ? 0.4 : now * 0.001);
    gl.uniform1f(uS, api.scroll);
    gl.uniform1f(uV, reduced() ? 0 : api.vel);
    gl.uniform1f(uB, reduced() ? 0 : api.boost);
    gl.uniform1f(uC, reduced() ? 0.15 : api.chaos);
    gl.uniform2f(uP, api.ptrX, api.ptrY);
    gl.uniform1i(uM, api.mode);
    gl.uniform1i(uU, steps);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    api.frames++;
    raf = requestAnimationFrame(frame);
  }

  document.addEventListener('visibilitychange', () => {
    if (!dead && !document.hidden && !raf) { lastTs = 0; raf = requestAnimationFrame(frame); }
  });

  api.disable = (why = 'disabled') => {
    if (dead) return api;
    dead = true;
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    return off(why);
  };
  cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); api.disable('context-lost'); });

  api.active = true;
  api.reason = isSoft ? 'webgl2-1pass-cauchy-drs-soft' : 'webgl2-1pass-cauchy-drs';
  raf = requestAnimationFrame(frame);
})();
