/* Sakugra progressive WebGL2 live-ink scroll accelerator (zero deps, zero requests). Optional: an overlay that only
   inks while the page scrolls (Copperplate burin relief + 2-drum riso registration slip + Cauchy fluted-glass
   dispersion) and is fully clear at rest. The deterministic Canvas2D stage underneath is never read or written,
   and any __sakugraSite deterministic readback switches this layer off for good. */
(() => {
  'use strict';
  const api = { active: false, reason: '', frames: 0, disable: () => {} };
  window.__sakugraScrollGpu = api;
  const off = (why) => { api.active = false; api.reason = why; return api; };

  if (typeof WebGL2RenderingContext === 'undefined') return off('no-webgl2');
  if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) return off('reduced-motion');
  const stage = document.getElementById('atelier');
  const host = stage && stage.parentElement;
  if (!host) return off('no-stage');

  const cv = document.createElement('canvas');
  cv.className = 'gpu-ink';
  cv.setAttribute('aria-hidden', 'true');
  // A software rasteriser (headless SwiftShader, llvmpipe) fails creation here and we stay on Canvas2D.
  const gl = cv.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false, powerPreference: 'low-power', failIfMajorPerformanceCaveat: true });
  if (!gl) return off('no-hw-webgl2');
  const dbg = gl.getExtension('WEBGL_debug_renderer_info');
  if (dbg && /swiftshader|llvmpipe|softpipe|software|basic render/i.test(String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)))) return off('software-renderer');

  const VS = `#version 300 es
in vec2 a;
void main(){ gl_Position = vec4(a, 0.0, 1.0); }`;
  // n(l) = A + B / l^2 (Cauchy, l in um) bends each ink channel by its own index through vertical glass flutes.
  const FS = `#version 300 es
precision highp float;
uniform vec2 R;
uniform float V, P, T;
out vec4 o;
float burin(vec2 p, float s){
  float d = p.y + 0.38 * p.x + 0.035 * sin(p.x * 9.0 + P * 18.0);
  float w = 0.5 - abs(fract(d * R.y / s) - 0.5);
  return smoothstep(0.16, 0.02, w);
}
void main(){
  vec2 uv = gl_FragCoord.xy / R;
  float v = clamp(abs(V) * 7.0, 0.0, 1.0);
  float fl = fract(uv.x * R.x / 22.0) * 2.0 - 1.0;
  vec3 lam = vec3(0.65, 0.55, 0.45);
  vec3 bend = fl * (1.5 + 0.0042 / (lam * lam) - 1.0) * 0.018 * v;
  float slip = V * 0.012;
  float verm = burin(uv + vec2(bend.r, slip), 6.0);
  float cob = burin(uv + vec2(bend.b, -slip) + vec2(0.0, 0.5 / R.y * 6.0), 6.0);
  float key = burin(uv + vec2(bend.g, 0.0), 9.0) * 0.6;
  float edge = smoothstep(0.0, 0.18, uv.x) * smoothstep(1.0, 0.82, uv.x) * smoothstep(0.0, 0.18, uv.y) * smoothstep(1.0, 0.82, uv.y);
  float a = v * edge * 0.22;
  vec3 ink = vec3(1.0, 0.247, 0.18) * verm + vec3(0.114, 0.231, 0.447) * cob + vec3(0.07, 0.063, 0.055) * key;
  float cov = clamp(verm + cob + key, 0.0, 1.0);
  o = vec4(ink * a, cov * a);
}`;
  const sh = (type, src) => {
    const s = gl.createShader(type);
    gl.shaderSource(s, src);
    gl.compileShader(s);
    return gl.getShaderParameter(s, gl.COMPILE_STATUS) ? s : null;
  };
  const vs = sh(gl.VERTEX_SHADER, VS), fs = sh(gl.FRAGMENT_SHADER, FS);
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
  const uR = gl.getUniformLocation(prog, 'R'), uV = gl.getUniformLocation(prog, 'V');
  const uP = gl.getUniformLocation(prog, 'P'), uT = gl.getUniformLocation(prog, 'T');
  host.appendChild(cv);

  let raf = 0, vel = 0, lastY = window.scrollY, inked = false, dead = false;
  const size = () => {
    const r = host.getBoundingClientRect(), d = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width * d)), h = Math.max(1, Math.round(r.height * d));
    if (cv.width !== w || cv.height !== h) { cv.width = w; cv.height = h; }
  };
  const clear = () => { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); inked = false; };
  function frame(now) {
    if (dead) return;
    const y = window.scrollY, vh = Math.max(1, window.innerHeight);
    vel += ((y - lastY) / vh - vel) * 0.2;
    lastY = y;
    if (Math.abs(vel) < 0.0008) vel = 0;
    if (vel || inked) {
      size();
      gl.viewport(0, 0, cv.width, cv.height);
      if (!vel) clear(); // rest frame: fully transparent, the Canvas2D print shows untouched
      else {
        const max = Math.max(1, document.documentElement.scrollHeight - vh);
        gl.uniform2f(uR, cv.width, cv.height);
        gl.uniform1f(uV, vel);
        gl.uniform1f(uP, Math.min(1, y / max));
        gl.uniform1f(uT, now / 1000);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        inked = true;
        api.frames++;
      }
    }
    raf = requestAnimationFrame(frame);
  }
  api.disable = (why = 'disabled') => {
    if (dead) return api;
    dead = true;
    cancelAnimationFrame(raf);
    clear();
    cv.remove();
    const lose = gl.getExtension('WEBGL_lose_context');
    if (lose) lose.loseContext();
    return off(why);
  };
  cv.addEventListener('webglcontextlost', () => api.disable('context-lost'));

  // Deterministic readback (E2E, receipts) always runs on the pure Canvas2D path: the first call retires the GPU layer.
  const site = window.__sakugraSite;
  if (site) {
    for (const k of ['setProgress', 'setTorch', 'getCanvasSha256']) {
      const fn = site[k];
      if (typeof fn === 'function') site[k] = function (...args) { api.disable('deterministic-readback'); return fn.apply(this, args); };
    }
  }
  api.active = true;
  api.reason = 'webgl2';
  raf = requestAnimationFrame(frame);
})();
