/**
 * Headless Hardware-GPU WebGL2 + 3-Slot PBO + VAAPI/NVENC Video Baker (`headlessGpuVideoBaker.ts`).
 *
 * Launches invisible `--headless=new` Chromium bound to the discrete GPU (e.g. AMD Radeon RX 9070 XT
 * `radeonsi gfx1201 ACO`, avoiding legacy `headless: true` SwiftShader CPU emulation), renders
 * `#version 300 es` GLSL fragment shaders with a 3-slot `PIXEL_PACK_BUFFER` + `fenceSync` ring,
 * and streams raw binary RGBA batches over a `127.0.0.1` loopback socket directly into
 * `createRgbaHardwareH264Stream` (`h264_nvenc` -> `h264_vaapi` -> `h264_videotoolbox` -> `libx264`).
 */
import { createHash } from 'node:crypto';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { chromium } from 'playwright-core';
import {
  createRgbaHardwareH264Stream,
  type CinemaVideoEncoder,
  type ResolvedH264Encoder,
} from '@sakugra/cinema-gpu/node';
import { hardwareWebgl2BrowserArgs, resolveBrowserLaunch } from '@sakugra/contracts/node-host';

export type GpuUniformValue = number | readonly [number, number] | readonly [number, number, number] | readonly [number, number, number, number];

export interface HeadlessGpuShaderVideoOptions {
  width: number;
  height: number;
  fps: number;
  totalFrames: number;
  outPath: string;
  /** `#version 300 es` fragment shader body. Receives `uniform vec2 u_resolution; uniform float u_time; uniform int u_frame;` + custom uniforms. */
  fragmentShaderSource: string;
  /** Optional per-frame custom uniform dictionary (`float`, `vec2`, `vec3`, or `vec4`). */
  frameUniforms?: (frameIndex: number, timeSec: number) => Record<string, GpuUniformValue>;
  /** Optional WAV audio path muxed as AAC 256k (`-shortest`). */
  wavPath?: string;
  /** Hardware encoder preference (`'auto'` default -> `h264_nvenc` -> `h264_vaapi` -> `h264_videotoolbox` -> `libx264`). */
  encoder?: CinemaVideoEncoder;
  /** Frames grouped per binary loopback transfer (default `8`). */
  batchFrames?: number;
  /** Optional progress callback invoked in frame order. */
  onFrame?: (frameIndex: number, rgba: Uint8Array) => void;
}

export interface HeadlessGpuShaderVideoResult {
  outPath: string;
  bytes: number;
  mp4Sha256: string;
  rawFramesSha256: string;
  frames: number;
  width: number;
  height: number;
  fps: number;
  encoderUsed: ResolvedH264Encoder;
  gpuRenderer: string;
  gpuVendor: string;
  isHardwareGpu: boolean;
  elapsedMs: number;
  effectiveFps: number;
}

const FULLSCREEN_VERT_300ES = `#version 300 es
precision highp float;
out vec2 v_uv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  v_uv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
`;

export async function renderGlslFragmentShaderToMp4(
  opts: HeadlessGpuShaderVideoOptions,
): Promise<HeadlessGpuShaderVideoResult> {
  const t0 = performance.now();
  const width = Math.max(16, opts.width & ~1);
  const height = Math.max(16, opts.height & ~1);
  const fps = Math.max(1, opts.fps);
  const totalFrames = Math.max(1, Math.floor(opts.totalFrames));
  const frameBytes = width * height * 4;
  const batchFrames = Math.max(1, Math.min(16, opts.batchFrames ?? 8));

  const launch = resolveBrowserLaunch();
  if (!launch) {
    throw new Error('renderGlslFragmentShaderToMp4: no local Chromium browser found for WebGL2 GPU context');
  }

  const perFrameUniforms: Record<string, GpuUniformValue>[] = [];
  for (let f = 0; f < totalFrames; f++) {
    perFrameUniforms.push(opts.frameUniforms ? opts.frameUniforms(f, f / fps) : {});
  }

  const stream = createRgbaHardwareH264Stream({
    width,
    height,
    fps,
    outPath: opts.outPath,
    wavPath: opts.wavPath,
    encoder: opts.encoder ?? 'auto',
    inputPixelFormat: 'rgba',
    computeMode: 'gpu_fast',
  });
  const rawHash = createHash('sha256');
  let receivedFrames = 0;

  // Ephemeral 127.0.0.1 loopback server: zero base64/JSON serialization overhead and natural HTTP backpressure.
  const srv = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method === 'GET' && req.url === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'access-control-allow-origin': '*',
      });
      res.end('<!doctype html><canvas id="gl"></canvas>');
      return;
    }
    if (req.method === 'POST' && req.url?.startsWith('/batch')) {
      const chunks: Buffer[] = [];
      req.on('data', (c: Buffer) => chunks.push(c));
      req.on('end', () => {
        void (async () => {
          try {
            const buf = Buffer.concat(chunks);
            if (buf.byteLength % frameBytes !== 0) {
              throw new Error(`Invalid GPU frame batch size ${buf.byteLength} (not a multiple of ${frameBytes})`);
            }
            const count = buf.byteLength / frameBytes;
            for (let i = 0; i < count; i++) {
              const slice = new Uint8Array(buf.buffer, buf.byteOffset + i * frameBytes, frameBytes);
              rawHash.update(slice);
              opts.onFrame?.(receivedFrames, slice);
              await stream.writeFrame(slice);
              receivedFrames++;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end('{"ok":true}');
          } catch (err) {
            res.writeHead(500, { 'content-type': 'text/plain' });
            res.end(err instanceof Error ? err.message : String(err));
          }
        })();
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });
  srv.keepAliveTimeout = 60_000;
  srv.on('connection', (sock) => {
    sock.setNoDelay(true);
  });

  await new Promise<void>((resolveListen, rejectListen) => {
    srv.once('error', rejectListen);
    srv.listen(0, '127.0.0.1', () => resolveListen());
  });
  const port = (srv.address() as AddressInfo).port;
  const hw = hardwareWebgl2BrowserArgs();

  const browser = await chromium.launch({
    ...(launch.executablePath ? { executablePath: launch.executablePath } : {}),
    ...(launch.channel ? { channel: launch.channel } : {}),
    headless: hw.headless,
    args: [...launch.extraArgs, ...hw.args],
    // Chromium's SingletonSocket under a long worktree TMPDIR overflows the 107-byte AF_UNIX path (same fix as site_plates/bake.ts).
    env: { ...process.env, ...(process.platform === 'linux' ? { TMPDIR: '/tmp' } : {}) },
  });

  let gpuRenderer = 'unknown';
  let gpuVendor = 'unknown';
  try {
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });

    const gpuResult = await page.evaluate(
      async (cfg: {
        width: number;
        height: number;
        fps: number;
        totalFrames: number;
        batchFrames: number;
        vertSrc: string;
        fragSrc: string;
        perFrameUniforms: Record<string, GpuUniformValue>[];
      }) => {
        const canvas = document.getElementById('gl') as HTMLCanvasElement;
        canvas.width = cfg.width;
        canvas.height = cfg.height;
        const gl = canvas.getContext('webgl2', {
          alpha: false,
          antialias: false,
          depth: false,
          stencil: false,
          premultipliedAlpha: false,
          preserveDrawingBuffer: false,
          powerPreference: 'high-performance',
        });
        if (!gl) throw new Error('WebGL2 context unavailable in headless GPU baker');

        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        const renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
        const vendor = String(dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));

        const compile = (type: number, src: string): WebGLShader => {
          const sh = gl.createShader(type)!;
          gl.shaderSource(sh, src);
          gl.compileShader(sh);
          if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
            const info = gl.getShaderInfoLog(sh) ?? 'shader compile error';
            gl.deleteShader(sh);
            throw new Error(`GLSL compile failed: ${info}`);
          }
          return sh;
        };

        const vs = compile(gl.VERTEX_SHADER, cfg.vertSrc);
        const fs = compile(gl.FRAGMENT_SHADER, cfg.fragSrc);
        const prog = gl.createProgram()!;
        gl.attachShader(prog, vs);
        gl.attachShader(prog, fs);
        gl.linkProgram(prog);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
          throw new Error(`GLSL link failed: ${gl.getProgramInfoLog(prog)}`);
        }
        gl.useProgram(prog);

        // Offscreen RGBA8 FBO so viewport size is never clamped by headless window bounds
        const tex = gl.createTexture()!;
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cfg.width, cfg.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
        const fbo = gl.createFramebuffer()!;
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
        gl.viewport(0, 0, cfg.width, cfg.height);

        const vao = gl.createVertexArray()!;
        gl.bindVertexArray(vao);

        const locRes = gl.getUniformLocation(prog, 'u_resolution');
        const locTime = gl.getUniformLocation(prog, 'u_time');
        const locFrame = gl.getUniformLocation(prog, 'u_frame');
        if (locRes) gl.uniform2f(locRes, cfg.width, cfg.height);

        const locCache = new Map<string, WebGLUniformLocation | null>();
        const getLoc = (name: string): WebGLUniformLocation | null => {
          if (!locCache.has(name)) locCache.set(name, gl.getUniformLocation(prog, name));
          return locCache.get(name)!;
        };

        // 3-slot PIXEL_PACK_BUFFER + fenceSync async readback ring
        const frameBytes = cfg.width * cfg.height * 4;
        const rowBytes = cfg.width * 4;
        const RING = 3;
        const pbos = Array.from({ length: RING }, () => {
          const b = gl.createBuffer()!;
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, b);
          gl.bufferData(gl.PIXEL_PACK_BUFFER, frameBytes, gl.STREAM_READ);
          return b;
        });
        gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
        const syncs: (WebGLSync | null)[] = [null, null, null];
        const pendingFrame: number[] = [-1, -1, -1];

        const scratch = new Uint8Array(frameBytes);
        const batchBuf = new Uint8Array(cfg.batchFrames * frameBytes);
        let batchCount = 0;

        const flushBatch = async (): Promise<void> => {
          if (batchCount === 0) return;
          const view = batchBuf.subarray(0, batchCount * frameBytes);
          const res = await fetch('/batch', { method: 'POST', body: view });
          if (!res.ok) throw new Error(`Batch upload failed (${res.status}): ${await res.text()}`);
          batchCount = 0;
        };

        const drainSlot = async (slot: number): Promise<void> => {
          if (pendingFrame[slot] < 0) return;
          const sync = syncs[slot];
          if (sync) {
            // Wait up to 1ms per driver poll directly inside clientWaitSync (zero 4ms/100ms setTimeout clamp!)
            let status = gl.clientWaitSync(sync, gl.SYNC_FLUSH_COMMANDS_BIT, 1_000_000);
            let spins = 0;
            while (status === gl.TIMEOUT_EXPIRED && spins < 2000) {
              spins++;
              status = gl.clientWaitSync(sync, 0, 1_000_000);
            }
            gl.deleteSync(sync);
            syncs[slot] = null;
          }
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbos[slot]);
          gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, scratch);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);

          // Flip bottom-up WebGL rows into top-down video frame order directly into batchBuf
          const dstBase = batchCount * frameBytes;
          for (let y = 0; y < cfg.height; y++) {
            const srcOff = (cfg.height - 1 - y) * rowBytes;
            batchBuf.set(scratch.subarray(srcOff, srcOff + rowBytes), dstBase + y * rowBytes);
          }
          pendingFrame[slot] = -1;
          batchCount++;
          if (batchCount >= cfg.batchFrames) {
            await flushBatch();
          }
        };

        for (let f = 0; f < cfg.totalFrames; f++) {
          const slot = f % RING;
          if (pendingFrame[slot] >= 0) {
            await drainSlot(slot);
          }

          if (locTime) gl.uniform1f(locTime, f / cfg.fps);
          if (locFrame) gl.uniform1i(locFrame, f);
          const uMap = cfg.perFrameUniforms[f] ?? {};
          for (const [k, v] of Object.entries(uMap)) {
            const loc = getLoc(k);
            if (!loc) continue;
            if (typeof v === 'number') gl.uniform1f(loc, v);
            else if (v.length === 2) gl.uniform2f(loc, v[0], v[1]);
            else if (v.length === 3) gl.uniform3f(loc, v[0], v[1], v[2]);
            else if (v.length === 4) gl.uniform4f(loc, v[0], v[1], v[2], v[3]);
          }

          gl.drawArrays(gl.TRIANGLES, 0, 3);

          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, pbos[slot]);
          gl.readPixels(0, 0, cfg.width, cfg.height, gl.RGBA, gl.UNSIGNED_BYTE, 0);
          gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
          syncs[slot] = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
          gl.flush();
          pendingFrame[slot] = f;
        }

        // Drain remaining in-flight PBO slots in exact submission order
        const startSlot = cfg.totalFrames % RING;
        for (let k = 0; k < RING; k++) {
          const slot = (startSlot + k) % RING;
          if (pendingFrame[slot] >= 0) {
            await drainSlot(slot);
          }
        }
        await flushBatch();

        return { renderer, vendor };
      },
      {
        width,
        height,
        fps,
        totalFrames,
        batchFrames,
        vertSrc: FULLSCREEN_VERT_300ES,
        fragSrc: opts.fragmentShaderSource,
        perFrameUniforms,
      },
    );

    gpuRenderer = gpuResult.renderer;
    gpuVendor = gpuResult.vendor;
  } catch (err) {
    stream.abort(err instanceof Error ? err : new Error(String(err)));
    throw err;
  } finally {
    await browser.close().catch(() => {});
    srv.close();
  }

  if (receivedFrames !== totalFrames) {
    stream.abort(new Error(`Expected ${totalFrames} GPU frames, received ${receivedFrames}`));
    throw new Error(`renderGlslFragmentShaderToMp4: expected ${totalFrames} frames, received ${receivedFrames}`);
  }

  const fin = await stream.finish();
  const elapsedMs = Math.max(1, Math.round(performance.now() - t0));
  const isHardwareGpu = !/swiftshader|llvmpipe|softpipe|0x0000c0de/i.test(gpuRenderer);

  return {
    outPath: fin.outPath,
    bytes: fin.bytes,
    mp4Sha256: fin.sha256,
    rawFramesSha256: rawHash.digest('hex'),
    frames: fin.framesWritten,
    width,
    height,
    fps,
    encoderUsed: fin.encoder,
    gpuRenderer,
    gpuVendor,
    isHardwareGpu,
    elapsedMs,
    effectiveFps: Math.round((totalFrames / (elapsedMs / 1000)) * 10) / 10,
  };
}
