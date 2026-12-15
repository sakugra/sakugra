/**
 * Wave 1A tests: WebGL2 2-Pass MRT G-Buffer + `#version 300 es` Uber-Cartridge Shaders
 * + Deterministic CPU Fallback (`GpuViewportEngine`).
 */
import { describe, expect, it } from 'vitest';
import {
  PI,
  STYLE_CARTRIDGES,
  TAU,
  cos,
  sha256Hex,
  sin,
  verifyProvenanceReceipt,
  type PortalWindowLayerSpec,
} from '@sakugra/contracts';
import {
  GPU_KERNEL_IDS,
  GpuViewportEngine,
  MAX_GPU_KERNEL_ID,
  PASS1_GBUFFER_FRAG,
  PASS1_GBUFFER_VERT,
  PASS1_XRAY_FRAG,
  PASS2_FULLSCREEN_VERT,
  PASS2_UBER_FRAG,
  buildProceduralAsciiAtlasRgba,
  resolveGpuKernelId,
  type GpuMeshInput,
} from '../src/index.ts';

function buildSphereMesh(radius: number, lat = 14, lon = 22, innerRadius?: number): GpuMeshInput {
  const pos: number[] = [];
  const nrm: number[] = [];
  const idx: number[] = [];
  const partIds: number[] = [];
  const addShell = (r: number, part: number) => {
    const base = pos.length / 3;
    for (let i = 0; i <= lat; i++) {
      const th = (PI * i) / lat;
      for (let j = 0; j <= lon; j++) {
        const ph = (TAU * j) / lon;
        const nx = sin(th) * cos(ph);
        const ny = cos(th);
        const nz = sin(th) * sin(ph);
        pos.push(r * nx, r * ny, r * nz);
        nrm.push(nx, ny, nz);
        partIds.push(part);
      }
    }
    for (let i = 0; i < lat; i++) {
      for (let j = 0; j < lon; j++) {
        const a = base + i * (lon + 1) + j;
        const b = a + lon + 1;
        idx.push(a, b, a + 1, a + 1, b, b + 1);
      }
    }
  };
  addShell(radius, 1);
  if (innerRadius !== undefined) addShell(innerRadius, 4);
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(nrm),
    indices: new Uint32Array(idx),
    partIds: new Uint8Array(partIds),
  };
}

const OUTER_SPHERE = buildSphereMesh(0.85);
const NESTED_SPHERE = buildSphereMesh(0.85, 14, 22, 0.42);

function countDistinctRgb(rgba: Uint8Array): number {
  const seen = new Set<number>();
  for (let o = 0; o < rgba.length; o += 4) {
    seen.add((rgba[o] << 16) | (rgba[o + 1] << 8) | rgba[o + 2]);
  }
  return seen.size;
}

describe('cartridgeShadersGl2 GLSL sources and ASCII atlas', () => {
  it('emits valid #version 300 es MRT G-Buffer and X-Ray shader sources', () => {
    for (const src of [PASS1_GBUFFER_VERT, PASS1_GBUFFER_FRAG, PASS1_XRAY_FRAG, PASS2_FULLSCREEN_VERT, PASS2_UBER_FRAG]) {
      expect(src.startsWith('#version 300 es')).toBe(true);
    }
    expect(PASS1_GBUFFER_FRAG).toContain('layout(location = 0) out vec4 gDiffuse;');
    expect(PASS1_GBUFFER_FRAG).toContain('layout(location = 1) out vec4 gNormal;');
    expect(PASS1_GBUFFER_FRAG).toContain('layout(location = 2) out vec4 gMeta;');
    expect(PASS1_GBUFFER_FRAG).toContain('layout(location = 3) out vec4 gObjPos;');
    expect(PASS1_XRAY_FRAG).toContain('layout(location = 0) out vec4 gXray;');
    expect(PASS1_XRAY_FRAG).toContain('fresnel');
  });

  it('includes all cartridge kernel branches, portal stencil logic, and torch relight in Pass 2', () => {
    for (let k = 0; k <= MAX_GPU_KERNEL_ID; k++) {
      if (k === GPU_KERNEL_IDS.ramp_bayer_fallback) continue;
      expect(PASS2_UBER_FRAG).toContain(`kid == ${k}`);
    }
    expect(PASS2_UBER_FRAG).toContain('uPortalCount');
    expect(PASS2_UBER_FRAG).toContain('uPortalRects[8]');
    expect(PASS2_UBER_FRAG).toContain('uPortalMeta[8]');
    expect(PASS2_UBER_FRAG).toContain('uHasTorch');
    expect(PASS2_UBER_FRAG).toContain('uTorchUV');
    expect(PASS2_UBER_FRAG).toContain('uAsciiAtlas');
    expect(PASS2_UBER_FRAG).toContain('uGObjPos');
    expect(PASS2_UBER_FRAG).toContain('precision highp float;');
  });

  it('resolves all 33 STYLE_CARTRIDGES and required shorthand aliases cleanly', () => {
    for (const c of STYLE_CARTRIDGES) {
      const kid = resolveGpuKernelId(c.id);
      expect(kid).toBeGreaterThanOrEqual(0);
      expect(kid).toBeLessThanOrEqual(MAX_GPU_KERNEL_ID);
    }
    expect(resolveGpuKernelId('dore_engraving')).toBe(GPU_KERNEL_IDS.dore_flow_hatch);
    expect(resolveGpuKernelId('carved_linocut')).toBe(GPU_KERNEL_IDS.carved_linocut);
    expect(resolveGpuKernelId('risograph_overprint')).toBe(GPU_KERNEL_IDS.risograph_2ink);
    expect(resolveGpuKernelId('sobel_ascii')).toBe(GPU_KERNEL_IDS.sobel_ascii_glyph);
    expect(resolveGpuKernelId('comic_halftone')).toBe(GPU_KERNEL_IDS.comic_halftone);
    expect(resolveGpuKernelId('neoswiss_architectural_grid')).toBe(GPU_KERNEL_IDS.neoswiss_architectural_grid);
    expect(resolveGpuKernelId('cad_cutaway')).toBe(GPU_KERNEL_IDS.cad_blueprint_iso);
    expect(resolveGpuKernelId('art_deco_brass')).toBe(GPU_KERNEL_IDS.art_deco_sunburst_brass);
    expect(resolveGpuKernelId('pointcloud_depth_relight')).toBe(GPU_KERNEL_IDS.hologram_pointcloud);
    expect(resolveGpuKernelId('hologram_pointcloud')).toBe(GPU_KERNEL_IDS.hologram_pointcloud);
    expect(resolveGpuKernelId('raymarched_pbr_noir')).toBe(GPU_KERNEL_IDS.cauchy_pbr_noir);
    expect(resolveGpuKernelId('cauchy_pbr_noir')).toBe(GPU_KERNEL_IDS.cauchy_pbr_noir);
  });

  it('generates a deterministic 128x8 procedural 16-glyph ASCII atlas', () => {
    const a = buildProceduralAsciiAtlasRgba();
    const b = buildProceduralAsciiAtlasRgba();
    expect(a.width).toBe(128);
    expect(a.height).toBe(8);
    expect(a.rgba.length).toBe(128 * 8 * 4);
    expect(sha256Hex(a.rgba)).toBe(sha256Hex(b.rgba));
    for (let g = 0; g < 16; g++) {
      let lit = 0;
      for (let ly = 0; ly < 8; ly++) {
        for (let lx = 0; lx < 8; lx++) {
          if (a.rgba[(ly * 128 + g * 8 + lx) * 4] > 0) lit++;
        }
      }
      if (g === 6) expect(lit).toBe(0);
      else expect(lit).toBeGreaterThan(2);
    }
  });
});

describe('GpuViewportEngine CPU fallback', () => {
  const engine = new GpuViewportEngine(null);
  const styles = [
    'dore_engraving',
    'carved_linocut',
    'risograph_overprint',
    'sobel_ascii',
    'comic_halftone',
    'neoswiss_architectural_grid',
    'art_deco_brass',
    'pointcloud_depth_relight',
  ] as const;

  it('defaults to cpu_fallback when gl is null', () => {
    expect(engine.backend).toBe('cpu_fallback');
  });

  it('renders deterministic non-empty images across all core cartridge families', () => {
    const digests = new Set<string>();
    for (const cartridgeId of styles) {
      const a = engine.renderFrame(OUTER_SPHERE, { width: 96, height: 96, cartridgeId, computeSha256: true });
      const b = engine.renderFrame(OUTER_SPHERE, { width: 96, height: 96, cartridgeId, computeSha256: true });
      expect(a.rgba.length).toBe(96 * 96 * 4);
      expect(a.stats.backend).toBe('cpu_fallback');
      expect(a.stats.ai_generated_pixels).toBe(0);
      expect(a.stats.sha256).toBe(sha256Hex(a.rgba));
      expect(a.stats.sha256).toBe(b.stats.sha256);
      expect(countDistinctRgb(a.rgba)).toBeGreaterThanOrEqual(2);
      digests.add(a.stats.sha256!);
    }
    expect(digests.size).toBe(styles.length);
  });

  it('supports xray_translucent passMode and distinguishes nested geometry', () => {
    const outer = engine.renderFrame(OUTER_SPHERE, {
      width: 80, height: 80, cartridgeId: 'sobel_ascii', passMode: 'xray_translucent', computeSha256: true,
    });
    const nested = engine.renderFrame(NESTED_SPHERE, {
      width: 80, height: 80, cartridgeId: 'sobel_ascii', passMode: 'xray_translucent', computeSha256: true,
    });
    expect(nested.stats.sha256).not.toBe(outer.stats.sha256);
    const centerMean = (rgba: Uint8Array): number => {
      let sum = 0;
      let count = 0;
      for (let y = 34; y <= 46; y++) {
        for (let x = 34; x <= 46; x++) {
          const o = (y * 80 + x) * 4;
          sum += 0.299 * rgba[o] + 0.587 * rgba[o + 1] + 0.114 * rgba[o + 2];
          count++;
        }
      }
      return sum / count;
    };
    expect(centerMean(nested.rgba)).toBeGreaterThan(centerMean(outer.rgba) + 20);
  });

  it('composites portal layers (os_window, circle, split), torchUV, and captureReceipt', () => {
    const portals: PortalWindowLayerSpec[] = [
      {
        id: 'p_win', name: 'XRay', title: 'xray.exe', hudTag: 'XRAY', visible: true, solo: false,
        shape: 'os_window', widthFrac: 0.45, heightFrac: 0.4, cartridgeId: 'sobel_ascii',
        styleOverride: { passMode: 'xray_translucent', bgHex: '05070d', inkHex: 'eef6ff', accentHex: '58a6ff' },
        motion: { driver: 'static', centerX: 0.35, centerY: 0.35 },
        trail: { echoCount: 0, frameStep: 1 },
      },
      {
        id: 'p_circle', name: 'Iris', title: 'iris', hudTag: 'WIRE', visible: true, solo: false,
        shape: 'circle', widthFrac: 0.35, heightFrac: 0.35, cartridgeId: 'dore_engraving',
        styleOverride: { passMode: 'wire_silhouette', bgHex: 'f4efe6', inkHex: '141210' },
        motion: { driver: 'static', centerX: 0.7, centerY: 0.7 },
        trail: { echoCount: 0, frameStep: 1 },
      },
    ];
    const plain = engine.renderFrame(NESTED_SPHERE, { width: 96, height: 96, cartridgeId: 'dore_engraving', computeSha256: true });
    const withPortals = engine.renderFrame(NESTED_SPHERE, {
      width: 96, height: 96, cartridgeId: 'dore_engraving', portalLayers: portals, computeSha256: true,
    });
    const withTorch = engine.renderFrame(NESTED_SPHERE, {
      width: 96, height: 96, cartridgeId: 'dore_engraving', torchUV: [0.85, 0.2], computeSha256: true,
    });
    expect(withPortals.stats.sha256).not.toBe(plain.stats.sha256);
    expect(withTorch.stats.sha256).not.toBe(plain.stats.sha256);

    const u16Mesh: GpuMeshInput = {
      positions: OUTER_SPHERE.positions,
      normals: OUTER_SPHERE.normals,
      indices: new Uint16Array(OUTER_SPHERE.indices),
    };
    const cap = engine.captureReceipt(u16Mesh, { width: 64, height: 64, cartridgeId: 'art_deco_brass' }, 7);
    expect(cap.stats.ai_generated_pixels).toBe(0);
    expect(cap.receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
    expect(verifyProvenanceReceipt(cap.receipt)).toEqual([]);
  });

  it('renders E25 hologram_pointcloud with >= 88% #05070e void negative space and 3-stage torch relight', () => {
    const base = engine.renderFrame(NESTED_SPHERE, {
      width: 120, height: 120, cartridgeId: 'pointcloud_depth_relight', computeSha256: true,
    });
    const relit = engine.renderFrame(NESTED_SPHERE, {
      width: 120, height: 120, cartridgeId: 'pointcloud_depth_relight', torchUV: [0.15, 0.85], computeSha256: true,
    });
    expect(relit.stats.sha256).not.toBe(base.stats.sha256);
    // Check outer border bands (guaranteed outside the 0.85 sphere) keep >= 88% pitch-black #05070e void
    let outsideTotal = 0, outsideVoid = 0, warmCore = 0, cyanRing = 0;
    for (let y = 0; y < 120; y++) {
      for (let x = 0; x < 120; x++) {
        const o = (y * 120 + x) * 4;
        const r = base.rgba[o], g = base.rgba[o + 1], b = base.rgba[o + 2];
        const dx = (x + 0.5 - 60) / 60, dy = (y + 0.5 - 60) / 60;
        if (dx * dx + dy * dy > 0.92) {
          outsideTotal++;
          if (r === 5 && g === 7 && b === 14) outsideVoid++;
        } else {
          if (r > 220 && g > 165 && r > b + 30) warmCore++;
          if (b > 200 && g > 160 && b > r + 60) cyanRing++;
        }
      }
    }
    expect(outsideVoid / outsideTotal).toBeGreaterThanOrEqual(0.88);
    expect(warmCore).toBeGreaterThan(20);
    expect(cyanRing).toBeGreaterThan(20);
  });

  it('renders D16 cauchy_pbr_noir with >= 55% dark moody wet-basalt contrast, Cauchy dispersive rim, and warm PART_ACCENT glow', () => {
    const accentSphere: GpuMeshInput = {
      ...OUTER_SPHERE,
      partIds: Uint8Array.from(OUTER_SPHERE.partIds!, (p, i) => (OUTER_SPHERE.positions[i * 3 + 1] > 0.62 ? 4 : p)),
    };
    const noir = engine.renderFrame(accentSphere, {
      width: 120, height: 120, cartridgeId: 'raymarched_pbr_noir', computeSha256: true,
    });
    let insideTotal = 0, darkBasalt = 0, cyanRim = 0, warmAccent = 0;
    for (let y = 0; y < 120; y++) {
      for (let x = 0; x < 120; x++) {
        const o = (y * 120 + x) * 4;
        if (noir.rgba[o] === 7 && noir.rgba[o + 1] === 8 && noir.rgba[o + 2] === 12) continue;
        const r = noir.rgba[o], g = noir.rgba[o + 1], b = noir.rgba[o + 2];
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        if (r > 165 && r > b + 45) {
          warmAccent++;
          continue;
        }
        insideTotal++;
        if (lum < 0.22) darkBasalt++;
        if (b > 145 && g > 120 && b > r + 30) cyanRim++;
      }
    }
    expect(darkBasalt / insideTotal).toBeGreaterThanOrEqual(0.55);
    expect(warmAccent).toBeGreaterThan(20);
    expect(cyanRim).toBeGreaterThan(15);
  });
});

describe('GpuViewportEngine live WebGL2 wiring', () => {
  it('executes 2-pass MRT drawBuffers and Pass 2 uber-shader against a WebGL2 context', () => {
    const drawBuffersCalls: number[][] = [];
    const drawElementsCalls: number[] = [];
    const drawArraysCalls: number[] = [];
    const mockGl = {
      VERTEX_SHADER: 0x8b31, FRAGMENT_SHADER: 0x8b30, COMPILE_STATUS: 0x8b81, LINK_STATUS: 0x8b82,
      TEXTURE_2D: 0x0de1, TEXTURE_MIN_FILTER: 0x2801, TEXTURE_MAG_FILTER: 0x2800,
      TEXTURE_WRAP_S: 0x2802, TEXTURE_WRAP_T: 0x2803, CLAMP_TO_EDGE: 0x812f,
      NEAREST: 0x2600, LINEAR: 0x2601, RGBA8: 0x8058, RGBA: 0x1908, UNSIGNED_BYTE: 0x1401,
      FRAMEBUFFER: 0x8d40, RENDERBUFFER: 0x8d41, DEPTH_COMPONENT24: 0x81a6, DEPTH_ATTACHMENT: 0x8d00,
      COLOR_ATTACHMENT0: 0x8ce0, COLOR_ATTACHMENT1: 0x8ce1, COLOR_ATTACHMENT2: 0x8ce2,
      ARRAY_BUFFER: 0x8892, ELEMENT_ARRAY_BUFFER: 0x8893, STATIC_DRAW: 0x88e4,
      FLOAT: 0x1406, UNSIGNED_SHORT: 0x1403, UNSIGNED_INT: 0x1405,
      DEPTH_TEST: 0x0b71, BLEND: 0x0be2, CULL_FACE: 0x0b44, ONE: 1,
      COLOR_BUFFER_BIT: 0x4000, DEPTH_BUFFER_BIT: 0x0100, TRIANGLES: 0x0004, TEXTURE0: 0x84c0,
      createShader: () => ({}), shaderSource: () => {}, compileShader: () => {},
      getShaderParameter: () => true, deleteShader: () => {},
      createProgram: () => ({}), attachShader: () => {}, linkProgram: () => {},
      getProgramParameter: () => true, deleteProgram: () => {}, useProgram: () => {},
      createVertexArray: () => ({}), bindVertexArray: () => {}, deleteVertexArray: () => {},
      createBuffer: () => ({}), bindBuffer: () => {}, bufferData: () => {}, deleteBuffer: () => {},
      enableVertexAttribArray: () => {}, disableVertexAttribArray: () => {},
      vertexAttribPointer: () => {}, vertexAttrib1f: () => {},
      createTexture: () => ({}), bindTexture: () => {}, texParameteri: () => {}, texImage2D: () => {},
      deleteTexture: () => {}, activeTexture: () => {},
      createFramebuffer: () => ({}), bindFramebuffer: () => {}, framebufferTexture2D: () => {},
      framebufferRenderbuffer: () => {}, deleteFramebuffer: () => {},
      createRenderbuffer: () => ({}), bindRenderbuffer: () => {}, renderbufferStorage: () => {},
      deleteRenderbuffer: () => {},
      drawBuffers: (bufs: number[]) => { drawBuffersCalls.push([...bufs]); },
      viewport: () => {}, enable: () => {}, disable: () => {}, depthMask: () => {},
      blendFunc: () => {}, clearColor: () => {}, clear: () => {},
      getUniformLocation: () => ({}),
      uniform1f: () => {}, uniform1i: () => {}, uniform2f: () => {}, uniform3f: () => {},
      uniform3fv: () => {}, uniform4fv: () => {}, uniform4iv: () => {},
      drawElements: (_m: number, c: number) => { drawElementsCalls.push(c); },
      drawArrays: (_m: number, _f: number, c: number) => { drawArraysCalls.push(c); },
      readPixels: (_x: number, _y: number, w: number, h: number, _f: number, _t: number, out: Uint8Array) => {
        for (let i = 0; i < w * h * 4; i += 4) {
          out[i] = 24; out[i + 1] = 220; out[i + 2] = 255; out[i + 3] = 255;
        }
      },
    } as unknown as WebGL2RenderingContext;

    const glEngine = new GpuViewportEngine(mockGl);
    expect(glEngine.backend).toBe('webgl2');
    const out = glEngine.renderFrame(OUTER_SPHERE, {
      width: 32, height: 32, cartridgeId: 'sobel_ascii', passMode: 'xray_translucent',
      torchUV: [0.5, 0.5], computeSha256: true,
    });
    expect(out.stats.backend).toBe('webgl2');
    expect(out.stats.ai_generated_pixels).toBe(0);
    expect(out.rgba[0]).toBe(24);
    expect(drawBuffersCalls[0]).toEqual([0x8ce0, 0x8ce1, 0x8ce2, 0x8ce3]);
    expect(drawElementsCalls.length).toBe(2);
    expect(drawArraysCalls).toEqual([3]);
    glEngine.dispose();
  });
});
