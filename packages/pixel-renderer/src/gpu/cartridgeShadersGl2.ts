/**
 * WebGL2 2-Pass 4-MRT G-Buffer v2 (`gDiffuse`, `gNormal`, `gMeta`, `gObjPos`) &
 * `#version 300 es` Uber-Cartridge GLSL Shaders (`cartridgeShadersGl2.ts`).
 *
 * Pass 1 emits 4 RGBA8 MRT attachments (`gDiffuse`, `gNormal`, `gMeta`, `gObjPos`) plus an
 * additive two-sided Fresnel X-ray thickness pass (`PASS1_XRAY_FRAG`).
 * Pass 2 runs the Shared Surface Prelude (`evalSharedSurfacePrelude` twin, top-down `ipx`,
 * fixed `[uLumaLo, uLumaHi]` window, RNM micro-relief, `uEnvMode` `0=dry_rag, 1=wet_night, 2=raking_torch`)
 * and 25 dedicated non-fallback GPU kernels (`kid 0..7, 9..25`) covering 100% of active Tier A/B/C cartridges.
 */
import {
  STYLE_CARTRIDGES,
  exp,
  pow,
  resolveStyleCartridge,
  type CompanionEnvironmentMode,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import { resolveB10DrumSlipPx } from '../b10RisographV2.ts';
import type { CartridgeApplyOptions } from '../cartridgeBridge.ts';

export const GPU_KERNEL_IDS = {
  dore_flow_hatch: 0,
  maritime_cluster_1bit: 1,
  carved_linocut: 2,
  risograph_2ink: 3,
  sobel_ascii_glyph: 4,
  comic_halftone: 5,
  neoswiss_architectural_grid: 6,
  art_deco_sunburst_brass: 7,
  ramp_bayer_fallback: 8,
  hologram_pointcloud: 9,
  cauchy_pbr_noir: 10,
  sfumato_mist_portal: 11,
  chiaroscuro_bayer: 12,
  dreamscape_arch_umbra: 13,
  chrome_reflection: 14,
  surreal_outline_flat: 15,
  kdesign_bento_block: 16,
  cad_blueprint_iso: 17,
  sakuga_impact_strobe: 18,
  hyperbloom_prism_rib: 19,
  xray_4pass: 20,
  spark_ridge_shimmer: 21,
  silver_starburst: 22,
  causal_datamosh: 23,
  quadtree_reticle: 24,
  webcore_cutout_collage: 25,
  y2k_lcd_scan: 26,
  phosphor_grain: 27,
  punk_halftone: 28,
  crt_aperture_grille: 29,
  affine_rgb555_dither: 30,
  liminal_jpeg_monolith: 31,
  chalk_tooth_biolum: 32,
  acidwave_mercury_grid: 33,
} as const;

export const MAX_GPU_KERNEL_ID = 33;

export const ENV_MODE_IDS: Readonly<Record<CompanionEnvironmentMode, 0 | 1 | 2>> = {
  dry_rag: 0,
  wet_night: 1,
  raking_torch: 2,
};

export function resolveCompanionEnvModeId(mode?: CompanionEnvironmentMode): 0 | 1 | 2 {
  if (!mode) return 0;
  return ENV_MODE_IDS[mode] ?? 0;
}

const CARTRIDGE_ALIASES: Readonly<Record<string, string>> = {
  risograph_overprint: 'risograph_2ink',
  comic_halftone: 'comic_halftone_12fps',
  art_deco_brass: 'art_deco_gilded_sunburst',
  art_deco_sunburst_brass: 'art_deco_gilded_sunburst',
  dore_flow_hatch: 'dore_engraving',
  maritime_cluster_1bit: 'maritime_1bit_stipple',
  linocut_chisel: 'carved_linocut',
  risograph_2drum: 'risograph_2ink',
  sobel_ascii_glyph: 'sobel_ascii',
  comic_benday_dot: 'comic_halftone_12fps',
  punk_halftone: 'vermilion_punk_zine',
  neoswiss_swell_rule: 'neoswiss_architectural_grid',
  cad_blueprint_iso: 'cad_cutaway',
  art_deco_sunburst_gilt: 'art_deco_gilded_sunburst',
  hologram_pointcloud: 'pointcloud_depth_relight',
  cauchy_pbr_noir: 'raymarched_pbr_noir',
  sfumato_mist_portal: 'sfumato_violet_portal',
  chiaroscuro_bayer: 'chiaroscuro_statue',
  dreamscape_arch_umbra: 'dreamscape_sunlit_portal',
  chrome_reflection: 'cybersigil_chrome',
  surreal_outline_flat: 'vector_surrealism_totem',
  kdesign_bento_block: 'kdesign_kinetic_bento',
  sakuga_impact_strobe: 'raw_sakuga_impact',
  hyperbloom_prism_rib: 'hyperbloom_fluted_halation',
  xray_4pass: 'technical_xray_4pass',
  spark_ridge_shimmer: 'spark_contour_mythic',
  silver_starburst: 'angelcore_silver_foil',
  quadtree_reticle: 'quadtree_reticles',
  webcore_cutout_collage: 'webcore_mixed_collage',
};

/** Resolve any canonical cartridge id, kernel id, or alias to a StyleCartridgeSpec. */
export function resolveGpuCartridgeSpec(cartridgeId: string): StyleCartridgeSpec {
  const direct = resolveStyleCartridge(cartridgeId);
  if (direct) return direct;
  const mapped = CARTRIDGE_ALIASES[cartridgeId];
  if (mapped) {
    const spec = resolveStyleCartridge(mapped);
    if (spec) return spec;
  }
  return STYLE_CARTRIDGES.find((c) => c.kernel === cartridgeId) ?? STYLE_CARTRIDGES[0];
}

/**
 * Map any Style Cartridge id or kernel name onto a deterministic GPU kernel id (`0..MAX_GPU_KERNEL_ID`).
 * Every active Tier A, Tier B, and Tier C cartridge resolves to a dedicated non-fallback kernel (`!== 8`).
 */
export function resolveGpuKernelId(cartridgeId: string): number {
  const spec = resolveGpuCartridgeSpec(cartridgeId);
  switch (spec.kernel) {
    case 'dore_flow_hatch': return GPU_KERNEL_IDS.dore_flow_hatch;
    case 'maritime_cluster_1bit': return GPU_KERNEL_IDS.maritime_cluster_1bit;
    case 'chalk_tooth_biolum': return GPU_KERNEL_IDS.chalk_tooth_biolum;
    case 'linocut_chisel': return GPU_KERNEL_IDS.carved_linocut;
    case 'risograph_2drum': return GPU_KERNEL_IDS.risograph_2ink;
    case 'sobel_ascii_glyph': return GPU_KERNEL_IDS.sobel_ascii_glyph;
    case 'comic_benday_dot': return GPU_KERNEL_IDS.comic_halftone;
    case 'punk_halftone': return GPU_KERNEL_IDS.punk_halftone;
    case 'neoswiss_swell_rule': return GPU_KERNEL_IDS.neoswiss_architectural_grid;
    case 'art_deco_sunburst_gilt': return GPU_KERNEL_IDS.art_deco_sunburst_brass;
    case 'hologram_pointcloud': return GPU_KERNEL_IDS.hologram_pointcloud;
    case 'cauchy_pbr_noir': return GPU_KERNEL_IDS.cauchy_pbr_noir;
    case 'sfumato_mist_portal': return GPU_KERNEL_IDS.sfumato_mist_portal;
    case 'chiaroscuro_bayer': return GPU_KERNEL_IDS.chiaroscuro_bayer;
    case 'dreamscape_arch_umbra': return GPU_KERNEL_IDS.dreamscape_arch_umbra;
    case 'chrome_reflection': return GPU_KERNEL_IDS.chrome_reflection;
    case 'acidwave_mercury_grid': return GPU_KERNEL_IDS.acidwave_mercury_grid;
    case 'surreal_outline_flat': return GPU_KERNEL_IDS.surreal_outline_flat;
    case 'kdesign_bento_block': return GPU_KERNEL_IDS.kdesign_bento_block;
    case 'cad_blueprint_iso': return GPU_KERNEL_IDS.cad_blueprint_iso;
    case 'sakuga_impact_strobe': return GPU_KERNEL_IDS.sakuga_impact_strobe;
    case 'hyperbloom_prism_rib': return GPU_KERNEL_IDS.hyperbloom_prism_rib;
    case 'xray_4pass': return GPU_KERNEL_IDS.xray_4pass;
    case 'spark_ridge_shimmer': return GPU_KERNEL_IDS.spark_ridge_shimmer;
    case 'silver_starburst': return GPU_KERNEL_IDS.silver_starburst;
    case 'causal_datamosh': return GPU_KERNEL_IDS.causal_datamosh;
    case 'quadtree_reticle': return GPU_KERNEL_IDS.quadtree_reticle;
    case 'webcore_cutout_collage': return GPU_KERNEL_IDS.webcore_cutout_collage;
    case 'y2k_lcd_scan': return GPU_KERNEL_IDS.y2k_lcd_scan;
    case 'phosphor_grain': return GPU_KERNEL_IDS.phosphor_grain;
    case 'crt_aperture_grille': return GPU_KERNEL_IDS.crt_aperture_grille;
    case 'affine_rgb555_dither': return GPU_KERNEL_IDS.affine_rgb555_dither;
    case 'liminal_jpeg_monolith': return GPU_KERNEL_IDS.liminal_jpeg_monolith;
    default: return GPU_KERNEL_IDS.ramp_bayer_fallback;
  }
}

/**
 * Shared CPU / WebGL2 Companion Environment lighting adjustment (`0=dry_rag`, `1=wet_night`, `2=raking_torch`).
 * Mirrors `applyCompanionEnv` in `PASS2_UBER_FRAG` line-for-line.
 */
export function evalCompanionEnvLuma(inp: {
  readonly shadedLuma: number;
  readonly envMode?: CompanionEnvironmentMode;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly lightDir: readonly [number, number, number];
  readonly uvX: number;
  readonly uvY: number;
  readonly torchUV?: readonly [number, number] | null;
}): number {
  const clamp = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);
  const mode = resolveCompanionEnvModeId(inp.envMode);
  if (mode === 0) return inp.shadedLuma;
  if (mode === 1) {
    // wet_night: damp shadow floor + rain-slick specular highlight lobe
    const ll = Math.sqrt(inp.lightDir[0] ** 2 + inp.lightDir[1] ** 2 + inp.lightDir[2] ** 2) || 1;
    const hx = inp.lightDir[0] / ll;
    const hy = inp.lightDir[1] / ll;
    const hz = inp.lightDir[2] / ll + 1;
    const hl = Math.sqrt(hx * hx + hy * hy + hz * hz) || 1;
    const ndh = Math.max(0, (inp.nx * hx + inp.ny * hy + inp.nz * hz) / hl);
    const wetSpec = pow(ndh, 16) * 0.34;
    return clamp(inp.shadedLuma * 0.82 + wetSpec);
  }
  // raking_torch: steep grazing side-torch emphasis
  let rx = -0.88;
  let ry = 0.26;
  let rz = 0.4;
  if (inp.torchUV) {
    rx = inp.torchUV[0] - inp.uvX;
    ry = -(inp.torchUV[1] - inp.uvY);
    rz = 0.28;
  }
  const rl = Math.sqrt(rx * rx + ry * ry + rz * rz) || 1;
  const ndr = Math.max(0, (inp.nx * rx + inp.ny * ry + inp.nz * rz) / rl);
  const att = inp.torchUV ? 1 / (1 + (rx * rx + ry * ry) * 3.2) : 1;
  return clamp(inp.shadedLuma * 0.44 + pow(ndr, 1.35) * 0.86 * att);
}

/**
 * Shared CPU / WebGL2 post-kernel Companion Environment tint (`wet_night` slate sheen, `raking_torch` warm falloff).
 */
export function applyCompanionEnvRgbTint(
  rgb: readonly [number, number, number],
  inside: boolean,
  envMode: CompanionEnvironmentMode | undefined,
  uvY: number,
  luma: number,
): [number, number, number] {
  const mode = resolveCompanionEnvModeId(envMode);
  if (mode === 0) return [rgb[0], rgb[1], rgb[2]];
  if (mode === 1) {
    if (!inside) {
      const puddle = uvY > 0.76 ? ((uvY - 0.76) / 0.24) * 0.16 : 0;
      return [
        Math.round(rgb[0] * 0.88 + 18 * puddle),
        Math.round(rgb[1] * 0.92 + 42 * puddle),
        Math.round(Math.min(255, rgb[2] * 1.04 + 68 * puddle)),
      ];
    }
    const cool = (1 - luma) * 0.14;
    return [
      Math.round(rgb[0] * (1 - cool) + 18 * cool),
      Math.round(rgb[1] * (1 - cool * 0.6) + 40 * cool * 0.6),
      Math.round(Math.min(255, rgb[2] * (1 - cool * 0.3) + 74 * cool * 0.3)),
    ];
  }
  if (!inside) return [rgb[0], rgb[1], rgb[2]];
  const warm = exp(-(1 - luma) * 2.2) * 0.12;
  return [
    Math.round(Math.min(255, rgb[0] + (255 - rgb[0]) * warm)),
    Math.round(Math.min(255, rgb[1] + (196 - rgb[1]) * warm * 0.7)),
    Math.round(Math.max(0, rgb[2] * (1 - warm * 0.45))),
  ];
}

/**
 * Per-frame values for the v13.1 `PASS2_UBER_FRAG` uniforms (B10 drum slip / clarity, A01 chrome + audioMod).
 * `clarity` 0 = auto (normal / edge salience); `uChrome3d` is 1 only for the A01 kernel.
 */
export function gpuCartridgeV2Uniforms(
  cartridgeId: string,
  opts: Pick<CartridgeApplyOptions, 'audioMod' | 'drumSlipPx'> & { readonly clarity?: number } = {},
): Record<'uDrumSlipPx' | 'uClarity' | 'uChrome3d' | 'uChromeExposure' | 'uRimEnergy' | 'uSparkGain', number> {
  const a = opts.audioMod ?? {};
  return {
    uDrumSlipPx: resolveB10DrumSlipPx(opts),
    uClarity: opts.clarity ?? 0,
    uChrome3d: resolveGpuCartridgeSpec(cartridgeId).kernel === 'chrome_reflection' ? 1 : 0,
    uChromeExposure: a.chromeExposure ?? 0,
    uRimEnergy: a.rimEnergy ?? 0,
    uSparkGain: a.sparkGain ?? 0,
  };
}

// 16 procedural 8x8 glyphs (MSB=col 0): 0:`\`, 1:`/`, 2:`-`, 3:`|`, 4:`[+]`, 5:`.`, 6:` `, 7:`:`, 8:`;`, 9:`!`, 10:`i`, 11:`t`, 12:`C`, 13:`0`, 14:`8`, 15:`@`
const ATLAS_BITS: readonly (readonly number[])[] = [
  [0x80, 0x40, 0x20, 0x10, 0x08, 0x04, 0x02, 0x01],
  [0x01, 0x02, 0x04, 0x08, 0x10, 0x20, 0x40, 0x80],
  [0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00, 0x00],
  [0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18, 0x18],
  [0xff, 0x81, 0x99, 0xbd, 0xbd, 0x99, 0x81, 0xff],
  [0x00, 0x00, 0x00, 0x18, 0x18, 0x00, 0x00, 0x00],
  [0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00],
  [0x00, 0x18, 0x18, 0x00, 0x00, 0x18, 0x18, 0x00],
  [0x00, 0x18, 0x18, 0x00, 0x18, 0x18, 0x20, 0x00],
  [0x18, 0x18, 0x18, 0x18, 0x18, 0x00, 0x18, 0x18],
  [0x18, 0x00, 0x38, 0x18, 0x18, 0x18, 0x3c, 0x00],
  [0x30, 0x30, 0xfc, 0x30, 0x30, 0x30, 0x1c, 0x00],
  [0x3c, 0x66, 0xc0, 0xc0, 0xc0, 0x66, 0x3c, 0x00],
  [0x3c, 0x66, 0xc7, 0xcb, 0xe3, 0x66, 0x3c, 0x00],
  [0x3c, 0x66, 0x66, 0x3c, 0x66, 0x66, 0x3c, 0x00],
  [0x7e, 0xc3, 0xdd, 0xd5, 0xdd, 0xc0, 0x7e, 0x00],
];

/** Build deterministic 128x8 RGBA8 SDF/bitmap texture atlas for 16 procedural 8x8 ASCII glyphs. */
export function buildProceduralAsciiAtlasRgba(): { width: number; height: number; rgba: Uint8Array } {
  const width = 128;
  const height = 8;
  const rgba = new Uint8Array(width * height * 4);
  const bitAt = (g: number, x: number, y: number): boolean =>
    x >= 0 && x < 8 && y >= 0 && y < 8 && ((ATLAS_BITS[g][y] >> (7 - x)) & 1) === 1;
  for (let g = 0; g < 16; g++) {
    for (let ly = 0; ly < 8; ly++) {
      for (let lx = 0; lx < 8; lx++) {
        const hit = bitAt(g, lx, ly);
        let near = false;
        if (!hit) {
          for (let dy = -1; dy <= 1 && !near; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (bitAt(g, lx + dx, ly + dy)) { near = true; break; }
            }
          }
        }
        const o = (ly * width + g * 8 + lx) * 4;
        rgba[o] = rgba[o + 1] = rgba[o + 2] = hit ? 255 : 0;
        rgba[o + 3] = hit ? 255 : near ? 72 : 0;
      }
    }
  }
  return { width, height, rgba };
}

export const PASS1_GBUFFER_VERT = `#version 300 es
precision highp float;
layout(location = 0) in vec3 aPosition;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in float aPartId;
layout(location = 3) in float aTone;
layout(location = 4) in vec3 aRestPos;
uniform float uYawRad;
uniform float uPitchRad;
uniform float uZoom;
uniform float uAspect;
uniform float uCamDist;
uniform vec3 uAabbMin;
uniform vec3 uAabbExtent;
out vec3 vNormal;
out float vLinearDepth;
out float vPartId;
out float vTone;
out vec3 vObjPos;
void main() {
  float cy = cos(uYawRad), sy = sin(uYawRad), cp = cos(uPitchRad), sp = sin(uPitchRad);
  float x1 = cy * aPosition.x + sy * aPosition.z;
  float z1 = -sy * aPosition.x + cy * aPosition.z;
  float y2 = cp * aPosition.y - sp * z1;
  float z2 = sp * aPosition.y + cp * z1;
  float n1 = cy * aNormal.x + sy * aNormal.z;
  float k1 = -sy * aNormal.x + cy * aNormal.z;
  vec3 vn = vec3(n1, cp * aNormal.y - sp * k1, sp * aNormal.y + cp * k1);
  float nl = length(vn);
  vNormal = nl > 1e-6 ? vn / nl : vec3(0.0, 0.0, 1.0);
  float halfH = 1.1 / max(uZoom, 0.05);
  gl_Position = vec4(x1 / (halfH * max(uAspect, 0.05)), y2 / halfH, -z2 * 0.25, 1.0);
  vLinearDepth = clamp((uCamDist - z2) / 8.0, 0.0, 1.0);
  vPartId = aPartId;
  vTone = aTone;
  vObjPos = clamp((aRestPos - uAabbMin) / max(uAabbExtent, vec3(1e-4)), 0.0, 1.0);
}`;

export const PASS1_GBUFFER_FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in float vLinearDepth;
in float vPartId;
in float vTone;
in vec3 vObjPos;
uniform vec3 uLightDir;
layout(location = 0) out vec4 gDiffuse;
layout(location = 1) out vec4 gNormal;
layout(location = 2) out vec4 gMeta;
layout(location = 3) out vec4 gObjPos;
void main() {
  vec3 n = normalize(vNormal);
  if (n.z < 0.0) n = -n;
  float lambert = max(0.0, dot(n, normalize(uLightDir)));
  float rim = pow(1.0 - max(0.0, n.z), 2.0);
  float lum = clamp((0.2 + 0.64 * lambert + 0.2 * rim) * vTone, 0.0, 1.0);
  gDiffuse = vec4(vec3(lum), 1.0);
  gNormal = vec4(n * 0.5 + 0.5, 1.0);
  // Pack [partId/255, linearDepthHi, linearDepthLo, shadowMask]
  float ds = clamp(vLinearDepth, 0.0, 1.0) * 255.0;
  gMeta = vec4(clamp(vPartId / 255.0, 0.0, 1.0), floor(ds) / 255.0, fract(ds), 1.0);
  gObjPos = vec4(clamp(vObjPos, 0.0, 1.0), 1.0);
}`;

export const PASS1_XRAY_FRAG = `#version 300 es
precision highp float;
in vec3 vNormal;
in float vLinearDepth;
in float vPartId;
in float vTone;
in vec3 vObjPos;
layout(location = 0) out vec4 gXray;
void main() {
  vec3 n = normalize(vNormal);
  float g = 1.0 - abs(n.z + vObjPos.x * 0.0);
  float fresnel = 0.14 + 0.92 * g * g;
  gXray = vec4(fresnel * 0.18, clamp(vLinearDepth, 0.0, 1.0) * 0.15, 1.0 / 32.0, 1.0);
}`;

export const PASS2_FULLSCREEN_VERT = `#version 300 es
precision highp float;
out vec2 vUv;
void main() {
  vec2 pos = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = pos;
  gl_Position = vec4(pos * 2.0 - 1.0, 0.0, 1.0);
}`;

export const PASS2_UBER_FRAG = `#version 300 es
precision highp float;
in vec2 vUv;
uniform sampler2D uGDiffuse;
uniform sampler2D uGNormal;
uniform sampler2D uGMeta;
uniform sampler2D uGXray;
uniform sampler2D uAsciiAtlas;
uniform sampler2D uGObjPos;
uniform sampler2D uReliefTex;
uniform vec2 uResolution;
uniform int uKernelId;
uniform int uPassMode;
uniform float uTimeSec;
uniform vec3 uLightDir;
uniform vec3 uBgColor;
uniform vec3 uInkColor;
uniform vec3 uAccentColor;
uniform vec3 uRamp[8];
uniform int uRampLen;
uniform float uCellScale;
uniform float uContrast;
uniform float uInvert;
uniform float uGridOpacity;
uniform float uHasTorch;
uniform vec2 uTorchUV;
uniform int uPortalCount;
uniform vec4 uPortalRects[8];
uniform ivec4 uPortalMeta[8];
uniform vec4 uPortalParams[8];
uniform vec3 uPortalBg[8];
uniform vec3 uPortalInk[8];
uniform vec3 uPortalAccent[8];
// v13.1 B10 / A01 chrome inputs; unset GL uniforms read 0 = locked drums, auto clarity, legacy ramp, no audio.
uniform float uDrumSlipPx;
uniform float uClarity;
uniform float uChrome3d;
uniform float uChromeExposure;
uniform float uRimEnergy;
uniform float uSparkGain;
// v14 Shared Surface Prelude, RNM SurfaceRelief & Companion Environment uniforms:
uniform float uLumaLo;
uniform float uLumaHi;
uniform int uEnvMode;
uniform float uReliefStrength;
out vec4 fragColor;

const float BAYER4[16] = float[16](
  0.0/15.0, 8.0/15.0, 2.0/15.0, 10.0/15.0,
  12.0/15.0, 4.0/15.0, 14.0/15.0, 6.0/15.0,
  3.0/15.0, 11.0/15.0, 1.0/15.0, 9.0/15.0,
  15.0/15.0, 7.0/15.0, 13.0/15.0, 5.0/15.0
);
const float CLUSTER4[16] = float[16](
  12.0/15.0, 5.0/15.0, 6.0/15.0, 13.0/15.0,
  4.0/15.0, 0.0/15.0, 1.0/15.0, 7.0/15.0,
  11.0/15.0, 3.0/15.0, 2.0/15.0, 8.0/15.0,
  15.0/15.0, 10.0/15.0, 9.0/15.0, 14.0/15.0
);

float hash01(vec2 p, float seed) {
  vec3 p3 = fract(vec3(p.xyx + seed) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
uint detHash3(ivec3 c, int s) {
  int h = c.x * 374761393 + c.y * 668265263 + c.z * -2048144777 + s * 1442695041;
  h = (h ^ (h >> 13)) * 1274126177;
  return uint(h ^ (h >> 16));
}
float luma601(vec3 rgb) {
  return dot(rgb, vec3(0.299, 0.587, 0.114));
}
int matIdx(ivec2 px) { return ((px.y & 3) << 2) | (px.x & 3); }
vec3 sampleRamp(float t) {
  int n = max(uRampLen, 2);
  float u = clamp(t, 0.0, 1.0) * float(n - 1);
  int i0 = min(n - 2, int(floor(u)));
  return mix(uRamp[i0], uRamp[i0 + 1], u - float(i0));
}
float sampleAsciiGlyph(int slot, vec2 cellUv) {
  float u = (float(clamp(slot, 0, 15)) + clamp(cellUv.x, 0.02, 0.98)) / 16.0;
  return texture(uAsciiAtlas, vec2(u, clamp(cellUv.y, 0.02, 0.98))).r;
}
float lumAt(vec2 uv) {
  vec4 d = texture(uGDiffuse, uv);
  return luma601(d.rgb) * d.a;
}
float sq1(float v) { return v * v; }

// Camera-space Reoriented Normal Mapping (RNM) attenuating micro-normals near silhouettes (macroNz -> 0).
vec3 blendNormalsRnm(vec3 macroN, vec2 microXY, float strength) {
  float att = clamp(max(0.0, macroN.z) / 0.35, 0.0, 1.0);
  float eff = clamp(strength, 0.0, 2.5) * att * att * (3.0 - 2.0 * att);
  if (eff <= 1e-5) return macroN;
  vec2 u = microXY * eff;
  float u2 = dot(u, u);
  if (u2 > 0.98) u *= sqrt(0.98 / u2);
  float uz = sqrt(max(0.0, 1.0 - dot(u, u)));
  float tz = macroN.z + 1.0;
  float dotTV = -macroN.x * u.x - macroN.y * u.y + tz * uz;
  return normalize(vec3(macroN.x * dotTV + u.x * tz, macroN.y * dotTV + u.y * tz, tz * dotTV - uz * tz));
}

// Octave-nested anti-aliased Tonal Art Map hatch (CPU twin: surfaceAnchoredHatch.ts)
float evalOctaveHatch(vec3 objPos, vec3 dObjDx, vec3 dObjDy, vec3 axis, float darkness, float targetPeriodPx) {
  if (darkness <= 1e-4) return 0.0;
  if (darkness >= 0.9999) return 1.0;
  float swellArg = (objPos.x * 1.7 - objPos.z * 1.5 + objPos.y * 0.6) * 6.2831853;
  float dSwell = 0.022 * 6.2831853 * cos(swellArg);
  vec3 grad = axis + vec3(1.7, 0.6, -1.5) * dSwell;
  float u = dot(objPos, axis) + 0.022 * sin(swellArg);
  float duPx = max(1e-4, length(vec2(dot(grad, dObjDx), dot(grad, dObjDy))));
  float baseFreq = 6.0;
  float idealFreq = 1.0 / (max(1.5, targetPeriodPx) * duPx);
  float lod = clamp(idealFreq > baseFreq ? log2(idealFreq / baseFreq) : 0.0, 0.0, 4.9999);
  float octIdx = floor(lod);
  float f = lod - octIdx;
  float freqK = baseFreq * exp2(octIdx);
  float ph = fract(u * freqK);
  float dCoarse = min(ph, 1.0 - ph) * 2.0;
  float aa = clamp(freqK * duPx * 1.9, 0.035, 0.42);
  float wParent = darkness * (1.0 - 0.5 * f);
  float wChild = darkness * (0.5 * f);
  float covP = 1.0 - smoothstep(wParent - aa, wParent + aa, dCoarse);
  float covC = wChild > 1e-4 ? (1.0 - smoothstep(wChild - aa, wChild + aa, 1.0 - dCoarse)) * smoothstep(0.0, 0.12, f) : 0.0;
  return clamp(covP + covC, 0.0, 1.0);
}

// ---- B10 v2/v3 helpers (CPU twin: b10RisographV2.ts)
float b10Hash(ivec2 p) {
  uint h = (uint(p.x) * 0x27d4eb2du) ^ (uint(p.y + 0x9e37) * 0x165667b1u);
  h = (h ^ (h >> 15u)) * 0x85ebca6bu;
  h ^= h >> 13u;
  return float(h) / 4294967296.0;
}
float b10Fm(ivec2 p, int drum) {
  return fract(float(p.x) * 0.7548776662 + float(p.y) * 0.569840291 + 0.32 * b10Hash(p + ivec2(977 * drum, -drum)));
}
float b10Fiber(ivec2 q) {
  vec2 p = vec2(float(q.x) * 0.55, float(q.y) * 0.09), i = floor(p), f = p - i, s = f * f * (3.0 - 2.0 * f);
  ivec2 ii = ivec2(i);
  float a = b10Hash(ii), b = b10Hash(ii + ivec2(1, 0)), c = b10Hash(ii + ivec2(0, 1)), d = b10Hash(ii + ivec2(1, 1));
  return (a + (b - a) * s.x + (c - a) * s.y + (a - b - c + d) * s.x * s.y) > 0.62 ? 0.968 : 1.0;
}
float b10Shape(float d, float c) {
  if (d <= 0.08) return 0.0;
  if (d >= 0.86) return 1.0;
  float lo = 0.08 + 0.2 * c;
  return smoothstep(lo, lo + max(0.05, 0.78 - 0.4 * c), d);
}
float b10AmSpot(vec2 p, int drum, float cellPx) {
  float c = drum == 2 ? 0.9659258 : 0.2588190;
  float s = drum == 2 ? 0.2588190 : 0.9659258;
  vec2 rot = vec2(p.x * c - p.y * s, p.x * s + p.y * c) / max(1.25, cellPx);
  vec2 f = fract(rot) - 0.5;
  float spot = 0.5 - 0.25 * (cos(f.x * 6.2831853) + cos(f.y * 6.2831853));
  float soy = 0.028 * (b10Fm(ivec2(floor(p)), drum) - 0.5);
  return clamp(spot + soy, 0.01, 0.99);
}
float b10RedV3At(vec2 uv) {
  vec4 d = texture(uGDiffuse, uv);
  if (d.a <= 0.5) return 0.0;
  vec3 nAt = normalize(texture(uGNormal, uv).xyz * 2.0 - 1.0);
  if (nAt.z < 0.0) nAt = -nAt;
  vec4 mAt = texture(uGMeta, uv);
  bool acc = int(floor(mAt.r * 255.0 + 0.5)) == 4;
  float lam = max(0.0, dot(nAt, normalize(uLightDir)));
  float rawL = clamp(0.6 * luma601(d.rgb) + 0.4 * lam, 0.0, 1.0);
  float hi = max(uLumaLo + 0.05, uLumaHi);
  float levL = clamp((rawL - uLumaLo) / (hi - uLumaLo), 0.0, 1.0);
  float litTone = clamp(levL * (0.62 + 0.38 * mAt.a), 0.0, 1.0);
  float dark = 1.0 - litTone;
  float redMid = smoothstep(0.09, 0.44, dark) * (1.0 - 0.28 * smoothstep(0.62, 1.0, dark));
  float warm = clamp((d.r - 0.5 * (d.g + d.b)) / 0.627, 0.0, 1.0);
  float rimAt = sq1(1.0 - max(0.0, nAt.z));
  return clamp(max(acc ? 0.94 : 0.0, redMid * 0.84 + 0.42 * warm + 0.15 * rimAt), 0.0, 1.0);
}

// ---- A01 analytic gothic chrome (CPU twin: a01Chrome3d.ts)
const float A01_WIN[6] = float[6](-2.3, -1.25, -0.62, 0.62, 1.25, 2.3);
vec3 a01Env(vec3 r) {
  const float HZ = -0.05;
  const vec3 RED = vec3(1.0, 0.2314, 0.1843);
  vec3 c;
  if (r.y > HZ) {
    float az = atan(r.x, r.z);
    float sky = 0.015 + 0.15 * exp(-(r.y - HZ) * 5.0) + 0.05 * exp(-sq1((r.y - 0.45) * 4.0));
    float lit = smoothstep(0.66, 0.72, r.y) * 1.7 * (0.85 + 0.15 * cos(az * 3.0));
    for (int i = 0; i < 6; i++) {
      float u = abs(az - A01_WIN[i]) / 0.12;
      if (u < 1.0 && u > 0.09 && r.y > 0.06 && r.y < 0.36 + 0.2 * sqrt(1.0 - u) && abs(r.y - 0.24) > 0.012) lit += 2.4;
    }
    c = vec3(sky * 0.85 + lit, sky * 0.93 + lit, sky * 1.12 + lit * 1.05);
  } else {
    float d = HZ - r.y, base = 0.006 + 0.03 * exp(-d * 8.0);
    float laser = 0.85 * exp(-sq1((d - 0.3) * 26.0)) + 0.12 * exp(-sq1((d - 0.3) * 6.0));
    c = vec3(base, base, base * 1.2) + laser * RED;
  }
  float hz = 2.6 * exp(-sq1((r.y - HZ) * 60.0)) + 0.25 * exp(-abs(r.y - HZ) * 14.0);
  c += vec3(hz, hz, hz * 1.04);
  if (r.z < 0.0) c += 0.55 * -r.z * (1.0 - smoothstep(-0.4, 0.25, r.y)) * RED;
  float s1 = max(0.0, dot(r, normalize(vec3(-0.5, 0.62, 0.6)))), s2 = max(0.0, dot(r, normalize(vec3(0.66, 0.3, 0.68))));
  return c + (40.0 * pow(s1, 1024.0) + 12.0 * pow(s2, 512.0)) * (1.0 + 2.0 * uSparkGain);
}
vec3 a01Chrome(vec3 n, float rim, bool glass, float shadowMask, vec3 accent) {
  vec3 e = a01Env(vec3(2.0 * n.z * n.x, 2.0 * n.z * n.y, 2.0 * n.z * n.z - 1.0));
  float fr = 1.0 - max(0.0, n.z), f5 = fr * fr * fr * fr * fr;
  float F = (glass ? 0.045 + 0.955 * f5 : 0.78 + 0.22 * f5) * (0.55 + 0.45 * shadowMask);
  vec3 c = e * F * vec3(0.95, 0.97, 1.0) + (glass ? vec3(0.012, 0.003, 0.004) : vec3(0.0))
    + 0.35 * (1.0 + 1.5 * uRimEnergy) * max(rim, fr * fr) * accent;
  return sqrt(clamp(1.0 - exp(-c * 1.6 * (1.0 + 0.6 * uChromeExposure)), 0.0, 1.0));
}

vec3 evalCartridge(
  int kid, vec2 px, vec2 fboUv, bool inside, vec3 nMacro, vec3 nShaded,
  float baseLuma, float torchLuma, float rim, float edgeMag, vec2 edgeG,
  int partId, float linearDepth, float shadowMask, vec3 objPos, vec3 dObjDx, vec3 dObjDy,
  vec4 gxSample, vec3 bg, vec3 ink, vec3 accent, float cellScale, float contrast, float gridOp
) {
  float cs = max(0.25, cellScale);
  vec2 dpx = floor(px / cs);
  ivec2 ipx = ivec2(dpx);
  float luma = kid == 9 ? baseLuma : torchLuma;
  float cLuma = clamp((luma - 0.5) * contrast + 0.5, 0.0, 1.0) * mix(0.65, 1.0, shadowMask);
  float gridLine = (mod(dpx.x, 16.0) < 1.0 || mod(dpx.y, 16.0) < 1.0) ? gridOp * 0.45 : 0.0;
  bool isAccent = inside && partId == 4;

  if (kid == 0) { // B06 dore_flow_hatch: gObjPos octave-nested AA wood engraving on warm #f4efe6 vellum ground
    vec3 vellum = vec3(0.957, 0.937, 0.902);
    vec3 burinInk = vec3(0.078, 0.071, 0.063);
    if (!inside) {
      float wave = mod(dpx.y + floor(sin(dpx.x * 0.03) * 1.5 + 0.5), 6.0) < 1.0 ? 0.07 : 0.0;
      return mix(vellum, burinInk, clamp(wave + gridLine * 0.35, 0.0, 1.0));
    }
    if (isAccent) return accent;
    const vec3 A1 = vec3(0.34, 0.88, 0.3316625);
    const vec3 A2 = vec3(-0.340143, 0.907089, 0.254068); // 40-deg contre-taille
    float period = 4.5 * cs;
    float tailleDark = smoothstep(0.88, 0.20, cLuma) * 0.86;
    float cov1 = evalOctaveHatch(objPos, dObjDx, dObjDy, A1, tailleDark, period);
    float contreDark = smoothstep(0.54, 0.16, cLuma) * 0.72;
    float cov2 = evalOctaveHatch(objPos, dObjDx, dObjDy, A2, contreDark, period * 1.05);
    float posCov = 1.0 - (1.0 - cov1) * (1.0 - cov2);
    float revMix = smoothstep(0.26, 0.14, cLuma);
    float whiteCarve = revMix > 1e-4 ? evalOctaveHatch(objPos, dObjDx, dObjDy, A1, smoothstep(0.03, 0.26, cLuma) * 0.34, period) : 0.0;
    float rimKey = smoothstep(0.62, 0.85, rim) * 0.92;
    float inkCov = clamp(max(rimKey, mix(posCov, 1.0 - whiteCarve, revMix)), 0.0, 1.0);
    return mix(vellum, burinInk, inkCov);
  }
  if (kid == 1) { // B07 maritime_cluster_1bit
    if (!inside) return (gridLine > 0.2 && ((ipx.x + ipx.y) & 1) == 0) ? ink : bg;
    return (rim > 0.55 || isAccent || cLuma > CLUSTER4[matIdx(ipx)] * 0.78 + 0.12) ? ink : bg;
  }
  if (kid == 2) { // B08 carved_linocut: two-block sumi key + vermilion spot with surface-anchored woodgrain chisel relief
    if (!inside) return mix(bg, accent, gridLine * 0.45);
    if (isAccent) return accent;
    float grain = fract((objPos.y * 14.0 + objPos.x * 3.5 + 0.04 * sin(objPos.z * 18.0)) / cs);
    float chisel = (grain < 0.22 && cLuma > 0.22 && cLuma < 0.76) ? 0.08 : cLuma;
    return rim > 0.68 ? bg : sampleRamp(clamp(chisel, 0.0, 1.0));
  }
  if (kid == 3) { // B10 risograph_2ink v3: 15/75-deg rotated AM screens + monotone 2-ink multiply + float drum slip
    ivec2 fp = ivec2(floor(px));
    float fib = b10Fiber(fp);
    vec3 paper = vec3(0.980, 0.965, 0.933);
    vec2 slip = vec2(uDrumSlipPx, uDrumSlipPx * 0.38);
    // FBO Y is bottom-up while top-down +Y slip shifts +ipx.y -> -fboUv.y
    vec2 slippedUv = clamp(fboUv + vec2(-slip.x, slip.y) / max(uResolution, vec2(1.0)), vec2(0.0), vec2(1.0));
    float rawR = b10RedV3At(slippedUv);
    if (!inside && rawR <= 0.02) return paper * fib;
    float halo = isAccent ? 0.94 : 0.0;
    float litTone = inside ? clamp(luma * (0.62 + 0.38 * shadowMask), 0.0, 1.0) : 1.0;
    float dark = 1.0 - litTone;
    float c = uClarity > 0.0 ? clamp(uClarity, 0.0, 1.0) : 0.0;
    float blueSh = smoothstep(0.38, 0.92, dark);
    float rawB = inside ? clamp(blueSh * 0.94 + edgeMag * 0.44 + rim * 0.16, 0.0, 1.0) * (1.0 - 0.65 * halo) : 0.0;
    float sb = c > 0.0 ? b10Shape(rawB, c) : rawB;
    float sr = c > 0.0 ? b10Shape(rawR, c * 0.85) : rawR;
    float cellPx = 3.6 * cs;
    float thB = b10AmSpot(px, 1, cellPx);
    float thR = b10AmSpot(px - slip, 2, cellPx);
    float covR = sr <= 0.01 ? 0.0 : (sr >= 0.985 ? 1.0 : smoothstep(thR - 0.025, thR + 0.025, sr));
    float covB = sb <= 0.01 ? 0.0 : (sb >= 0.985 ? 1.0 : smoothstep(thB - 0.025, thB + 0.025, sb));
    const vec3 TR = vec3(249.0/250.0, 72.0/246.0, 57.0/238.0);
    const vec3 TB = vec3(25.0/250.0, 51.0/246.0, 90.0/238.0);
    vec3 tr = (vec3(1.0) - covR * (vec3(1.0) - TR)) * (vec3(1.0) - covB * (vec3(1.0) - TB))
      + (covR * covB) * vec3(0.044, 0.024, 0.078);
    return paper * fib * clamp(tr, 0.0, 1.0);
  }
  if (kid == 4) { // C11 sobel_ascii_glyph
    vec2 cellUv = fract(dpx / 8.0);
    if (!inside && edgeMag < 0.12) return mix(bg, accent, (gridLine > 0.15 && length(cellUv - 0.5) < 0.15) ? 0.35 : 0.0);
    int slot = 6;
    if (rim > 0.42 || edgeMag > 0.28 || isAccent) {
      if (isAccent || edgeMag > 0.62) slot = 4;
      else if (abs(edgeG.x) > abs(edgeG.y) * 1.4) slot = 3;
      else if (abs(edgeG.y) > abs(edgeG.x) * 1.4) slot = 2;
      else slot = (edgeG.x * edgeG.y >= 0.0) ? 1 : 0;
    } else if (cLuma > 0.15) slot = 6 + min(9, int(floor(cLuma * 9.99)));
    if (sampleAsciiGlyph(slot, cellUv) < 0.5) return mix(bg, bg * 0.5 + ink * 0.18, cLuma);
    return isAccent ? accent : mix(accent, ink, cLuma);
  }
  if (kid == 5) { // D18 comic_halftone
    if (!inside) return bg;
    if (rim > 0.65) return vec3(0.04, 0.04, 0.055);
    if (isAccent) return accent;
    float cell = max(4.0, 6.0 * cs);
    vec2 rot = vec2(px.x * 0.8660254 - px.y * 0.5, px.x * 0.5 + px.y * 0.8660254) / cell;
    return length(fract(rot) - 0.5) * 1.4142 < (1.0 - cLuma) * 0.92 ? accent : vec3(0.957, 0.937, 0.902);
  }
  if (kid == 6) { // F30 neoswiss_architectural_grid: dark ink (#141210 uRamp[0]) swell-lines + grid on #f4efe6 rag paper
    vec3 darkInk = distance(ink, bg) > 0.25 ? ink : uRamp[0];
    if (!inside) {
      float colStep = max(8.0, floor(uResolution.x / (12.0 * cs)));
      float hair = mod(dpx.x, colStep) < 1.0 ? 0.55 : (mod(dpx.y, colStep * 2.0) < 1.0 ? 0.22 : 0.0);
      return mix(bg, darkInk, clamp(hair + gridLine * 0.35, 0.0, 1.0));
    }
    if (rim > 0.72) return darkInk;
    if (isAccent) return accent;
    float ring = fract((length(px - uResolution * 0.5) + nMacro.x * 3.0 + objPos.y * 4.0) / (5.0 * cs));
    float strokeW = (1.0 - cLuma) * 0.46;
    return abs(ring - 0.5) < strokeW ? darkInk : mix(bg, darkInk, (1.0 - cLuma) * 0.12);
  }
  if (kid == 7) { // F33 art_deco_sunburst_brass (Black-Paper Dark Deco, top-down px)
    vec3 umbra = vec3(0.110, 0.063, 0.086), crim = vec3(0.478, 0.137, 0.125), brass = vec3(0.871, 0.702, 0.322);
    if (!inside) {
      float hz = smoothstep(0.72, 1.0, px.y / max(1.0, uResolution.y));
      float col = max(0.0, 1.0 - abs(px.x - uResolution.x * 0.5) / max(1.0, uResolution.x * 0.44));
      float glow = hz * hz * (0.25 + 0.55 * col);
      vec3 sky = mix(mix(bg, crim, glow * 0.42), brass, glow * glow * 0.14);
      return mix(sky, brass, gridLine * 0.28);
    }
    if (isAccent) return cLuma < 0.15 ? mix(umbra, crim, clamp(cLuma / 0.15, 0.0, 1.0) * 0.75) : mix(brass, ink, clamp((cLuma - 0.15) * 0.85 + rim * 0.22, 0.0, 1.0));
    if ((rim > 0.62 && (cLuma > 0.22 || nMacro.y < -0.15)) || (rim > 0.66 && cLuma > 0.24)) {
      if (nMacro.x > 0.38 && cLuma < 0.34) return vec3(0.541, 0.651, 0.800);
      return mix(brass, ink, clamp((cLuma - 0.22) * 1.1 + rim * 0.35, 0.0, 1.0));
    }
    float key = clamp(cLuma * 0.72 + max(0.0, -nShaded.x * 0.38 - nShaded.y * 0.56 + nShaded.z * 0.32) * 0.48, 0.0, 1.0);
    if (key < 0.34) return bg;
    float u = clamp((key - 0.34) / 0.66 + sin(nMacro.x * 18.0) * 0.048 * (1.0 - min(1.0, abs(nMacro.y))), 0.0, 1.0);
    vec3 plane = u < 0.24 ? mix(umbra, crim, (u / 0.24) * 0.22)
      : (u < 0.52 ? mix(crim, brass, ((u - 0.24) / 0.28) * 0.22)
      : (u < 0.80 ? mix(brass, ink, ((u - 0.52) / 0.28) * 0.22) : ink));
    return (edgeMag > 0.55 && u >= 0.24) ? mix(plane, ink, 0.45) : plane;
  }
  if (kid == 9) { // E25 hologram_pointcloud: Solid-core #05070e LiDAR, gObjPos scanner-fan lattice, fixed top-down torch (no double-torch!)
    vec2 cell = floor(dpx / 3.0);
    ivec2 sub = ivec2(dpx - cell * 3.0);
    float hCell = hash01(cell, 25.0);
    ivec2 jit = ivec2(min(2.0, floor(hCell * 3.0)), min(2.0, floor(hash01(cell, 251.0) * 3.0)));
    int manh = abs(sub.x - jit.x) + abs(sub.y - jit.y);
    bool isCore = manh == 0;
    vec3 r1 = sampleRamp(0.25), r2 = sampleRamp(0.5), r3 = sampleRamp(0.75);
    if (!inside) {
      if (!isCore) return bg;
      vec2 cd = (px - vec2(uResolution.x * 0.5, uResolution.y * 0.58)) * vec2(1.0, 1.35);
      float rNorm = length(cd) / max(1.0, min(uResolution.x, uResolution.y));
      float ringBand = sin(rNorm * 52.0);
      if (edgeMag > 0.04 && hCell < clamp(edgeMag * 2.4, 0.0, 0.85)) {
        return mix(bg, mix(r2, r3, clamp(edgeMag * 2.0, 0.0, 1.0)), clamp(0.4 + edgeMag * 1.4, 0.0, 1.0));
      }
      if ((ringBand > 0.78 && hCell > 0.84) || (gridLine > 0.15 && hCell > 0.88)) return mix(r1, r2, clamp(ringBand, 0.0, 1.0));
      return bg;
    }
    vec2 topDownUv = px / max(uResolution, vec2(1.0));
    float torch;
    if (uHasTorch > 0.5) {
      vec2 td = uTorchUV - topDownUv;
      torch = clamp(max(0.0, dot(nShaded, normalize(vec3(td.x, -td.y, 0.42)))) / (1.0 + dot(td, td) * 3.8) * 1.28, 0.0, 1.0);
    } else {
      torch = max(0.0, dot(nShaded, normalize(vec3(0.55, -0.35, 0.76))));
    }
    float energy = clamp(max(torch * 0.84 + cLuma * 0.22, torch * 0.46 + cLuma * 0.54), 0.0, 1.0);
    if (isAccent) {
      if (isCore || rim > 0.55) return ink;
      if (manh == 1 && hCell < 0.72) return accent;
      return mix(bg, accent, 0.42 + 0.38 * energy);
    }
    if (rim > 0.68) {
      bool rimDot = isCore || manh == 1 || rim > 0.86 || (((ipx.x ^ ipx.y) & 1) == 0);
      vec3 rimHi = mix(r3, ink, clamp((energy - 0.52) * 1.8, 0.0, 1.0));
      return rimDot ? rimHi : r2;
    }
    // Surface-anchored gObjPos horizontal topographic contours + structured-light scanner_fan lattice
    float objHash = float(detHash3(ivec3(floor(objPos * 48.0)), 25) & 1023u) / 1023.0;
    float fanAngle = atan(objPos.x - 0.5, objPos.z - 0.5 + 1e-4);
    float fanBeam = cos(fanAngle * 36.0);
    float ringWave = sin(objPos.y * 88.0 + nMacro.z * 2.4) * 0.78 + fanBeam * 0.32;
    if (energy >= 0.30) {
      float tActive = (energy - 0.30) / 0.70;
      float tHot = clamp((energy - 0.60) / 0.28, 0.0, 1.0);
      bool hit = (ringWave > 0.12 - 0.12 * tHot && (isCore || (manh == 1 && ringWave > 0.52 - 0.36 * tHot && objHash < 0.36 + 0.54 * tActive)))
        || (isCore && (objHash < 0.22 + 0.68 * tActive || edgeMag > 0.32));
      if (hit) {
        vec3 coolPt = (isCore && ringWave > 0.40) ? r3 : mix(r2, r3, clamp(0.28 + 0.72 * clamp((energy - 0.30) / 0.36, 0.0, 1.0) * (isCore ? 1.0 : 0.55), 0.0, 1.0));
        vec3 warmPt = mix(accent, ink, isCore ? 0.45 + 0.55 * tHot : 0.28 * tHot);
        return mix(coolPt, warmPt, smoothstep(0.0, 1.0, tHot));
      }
      return mix(bg, r1, (0.20 + 0.36 * tActive) * max(0.0, ringWave));
    }
    float tLow = clamp(energy / 0.30, 0.0, 1.0);
    if (isCore && ringWave > 0.34 - 0.32 * tLow && objHash < 0.14 + 0.66 * tLow) {
      return (tLow > 0.65 && ringWave > 0.70) ? mix(r1, r2, (tLow - 0.65) * 1.8) : r1;
    }
    return bg;
  }
  if (kid == 10) { // D16 cauchy_pbr_noir: Real Smith-GGX microfacet BRDF + analytic volumetric spot-fog + 3-wavelength Cauchy glass
    vec2 uvTop = px / max(uResolution, vec2(1.0));
    // Analytic volumetric spot-fog cone from upper-left streetlamp (-0.45, 0.0 -> cone axis (0.42, 0.91))
    vec2 coneP = uvTop - vec2(0.18, -0.08);
    float axial = max(0.0, dot(coneP, normalize(vec2(0.38, 0.925))));
    float radial = length(coneP - normalize(vec2(0.38, 0.925)) * axial);
    float coneW = 0.08 + axial * 0.34;
    float spotFog = exp(-sq1(radial / max(0.04, coneW)) * 1.8) * exp(-axial * 0.75) * 0.26;
    if (!inside) {
      vec3 fogCol = mix(bg, vec3(0.075, 0.125, 0.205), clamp(spotFog + gridLine * 0.35, 0.0, 0.65));
      return fogCol;
    }
    if (isAccent) {
      float glow = clamp(cLuma * 0.78 + rim * 0.32, 0.0, 1.0);
      return glow < 0.5
        ? mix(vec3(0.486, 0.102, 0.071), vec3(0.839, 0.282, 0.122), glow * 2.0)
        : mix(vec3(0.839, 0.282, 0.122), vec3(1.0, 0.878, 0.612), (glow - 0.5) * 2.0);
    }
    // Real Smith-GGX specular lobe (per-part roughness)
    float rough = partId == 2 ? 0.22 : (partId == 3 ? 0.48 : 0.32);
    float a2 = sq1(rough * rough);
    vec3 V = vec3(0.0, 0.0, 1.0);
    vec3 L = normalize(uLightDir);
    vec3 H = normalize(L + V);
    float ndh = max(0.0, dot(nShaded, H));
    float ndv = max(0.04, dot(nShaded, V));
    float ndl = max(0.0, dot(nShaded, L));
    float denom = ndh * ndh * (a2 - 1.0) + 1.0;
    float D = a2 / max(1e-5, 3.14159265 * denom * denom);
    float kG = sq1(rough + 1.0) * 0.125;
    float G = (ndv / (ndv * (1.0 - kG) + kG)) * (ndl / (ndl * (1.0 - kG) + kG));
    float F0 = 0.06;
    float F = F0 + (1.0 - F0) * pow(1.0 - max(0.0, dot(H, V)), 5.0);
    float ggxSpec = clamp((D * G * F) / max(0.08, 4.0 * ndv) * ndl, 0.0, 1.0);

    float shFloor = smoothstep(0.0, 0.54, cLuma);
    float brush = 0.5 + 0.5 * sin(nMacro.x * 9.5 - nMacro.y * 4.8 + objPos.y * 12.0);
    float midBand = smoothstep(0.48, 0.90, cLuma) * (0.45 + 0.55 * brush);
    // 3-wavelength Cauchy dispersion: IOR(lambda) = 1.50 + B/lambda^2 -> R/G/B grazing Fresnel split
    float oneMinusV = 1.0 - max(0.0, nMacro.z);
    float rimK = clamp(max(pow(oneMinusV, 3.1) * (0.28 + 0.72 * cLuma), rim * (0.26 + 0.74 * cLuma)), 0.0, 1.0);
    float disp = nMacro.x * 0.78 - nMacro.y * 0.42;
    float cauchyR = clamp(-disp, 0.0, 1.0) * rimK * 0.54;
    float cauchyB = (0.36 + 0.64 * clamp(disp, 0.0, 1.0)) * rimK * 0.80;
    vec3 col = mix(vec3(0.027, 0.031, 0.047), vec3(0.078, 0.102, 0.153), shFloor);
    col = mix(col, vec3(0.220, 0.278, 0.400), clamp(midBand * 1.35, 0.0, 1.0));
    col = mix(col, vec3(0.620, 0.710, 0.860), smoothstep(0.46, 0.95, midBand));
    col = mix(col, vec3(0.960, 0.976, 1.0), clamp(ggxSpec * 0.88, 0.0, 1.0));
    col = vec3(mix(col.r, 0.965, cauchyR), mix(col.g, 0.659, cauchyR * 0.74), mix(col.b, 0.345, cauchyR * 0.32));
    col = vec3(mix(col.r, accent.r, cauchyB * 0.42), mix(col.g, accent.g, cauchyB * 0.86), mix(col.b, accent.b, cauchyB));
    col += vec3(0.05, 0.08, 0.13) * spotFog;
    return clamp(col, 0.0, 1.0);
  }
  if (kid == 11) { // E23 sfumato_mist_portal: swim-free gObjPos atmospheric mist & lost-edge violet sfumato
    if (isAccent) return accent;
    float mist = 0.5 + 0.3 * sin(objPos.x * 9.0 + objPos.z * 7.0) + 0.2 * cos(objPos.y * 11.0);
    if (!inside) {
      vec2 dc = px - uResolution * 0.5;
      float pinch = 0.35 + length(dc) / max(1.0, max(uResolution.x, uResolution.y));
      vec2 pg = mod(abs(dc * pinch), 10.0);
      float pGrid = (pg.x < 0.9 || pg.y < 0.9) ? 0.16 : 0.0;
      float bgMist = hash01(floor(dpx * 0.25), 23.0) * 0.28 + pGrid;
      return mix(mix(bg, sampleRamp(0.45), bgMist), accent, clamp(edgeMag * 1.3, 0.0, 0.65));
    }
    vec3 base = sampleRamp(clamp(cLuma * 0.64 + (mist - 0.5) * 0.16, 0.0, 1.0));
    return mix(base, accent, rim * 0.55);
  }
  if (kid == 12) { // B09 chiaroscuro_bayer: Caravaggio raking tenebrism & Bayer terminator stipple
    vec3 umbra = uRamp[0];
    if (!inside) return mix(umbra, vec3(0.114, 0.110, 0.129), gridLine * 0.35);
    if (isAccent) return accent;
    float ndl = dot(nShaded, normalize(vec3(-0.86, 0.42, 0.28)));
    float t = clamp((ndl - 0.20) * 1.6, 0.0, 1.0) * shadowMask;
    if (t <= 0.08) return umbra;
    if (t < 0.38) return ((t - 0.08) / 0.30 > BAYER4[matIdx(ipx)]) ? sampleRamp(0.4) : umbra;
    return (rim > 0.80 && ndl > 0.50) ? accent : sampleRamp(clamp(0.4 + (t - 0.38) * 0.97, 0.0, 1.0));
  }
  if (kid == 13) { // F28 dreamscape_arch_umbra: sunlit terracotta arch portal & cool sky-fill umbra
    const vec3 CERULEAN = vec3(0.247, 0.561, 0.824);
    const vec3 OCHRE = vec3(0.910, 0.698, 0.376);
    const vec3 SAGE = vec3(0.478, 0.588, 0.463);
    const vec3 WALL_UMBRA = vec3(0.227, 0.125, 0.173);
    if (!inside) {
      float u = (px.x - uResolution.x * 0.5) / max(1.0, uResolution.x);
      float v = px.y / max(1.0, uResolution.y);
      float dv = (v - 0.38) * 1.1;
      if (abs(u) < 0.20 && (v > 0.38 || length(vec2(u, dv)) < 0.20)) return mix(CERULEAN, OCHRE, smoothstep(0.20, 0.95, v));
      float umbra = (u + v * 0.55 > 0.42) ? 1.0 : 0.0;
      vec3 wall = mix(sampleRamp(0.5), sampleRamp(0.75), 0.35 + (1.0 - v) * 0.25);
      return mix(wall, WALL_UMBRA, umbra * 0.62 + gridLine * 0.15);
    }
    if (isAccent) return accent;
    float t = smoothstep(0.08, 0.92, cLuma);
    vec3 lit = sampleRamp(t);
    vec3 cool = mix(SAGE, CERULEAN, clamp(1.0 - t * 2.0, 0.0, 1.0));
    return mix(lit, cool, clamp(0.42 - t, 0.0, 1.0) * 1.2);
  }
  if (kid == 14) { // A01 chrome_reflection: dedicated analytic 3D gothic chrome reflections (per-portal safe!)
    if (!inside) return mix(bg, accent, gridLine * 0.32);
    return a01Chrome(nShaded, rim, isAccent, shadowMask, accent);
  }
  if (kid == 15) { // F31 surreal_outline_flat: constant-weight ivory keyline + Escher truchet + flat cel fills
    if (!inside) {
      if (edgeMag > 0.22) return vec3(1.0, 0.992, 0.965);
      vec2 cell = floor(dpx / 12.0);
      vec2 loc = dpx - cell * 12.0;
      bool flip = hash01(cell, 31.0) > 0.5;
      bool on = abs(flip ? (loc.x - loc.y) : (loc.x + loc.y - 11.0)) < 1.0;
      return on ? mix(bg, sampleRamp(0.25), 0.55) : bg;
    }
    if (isAccent) return accent;
    if (rim > 0.60 || edgeMag > 0.45) return bg;
    float stepT = cLuma < 0.33 ? 0.30 : (cLuma < 0.66 ? 0.55 : 0.85);
    return sampleRamp(clamp(stepT + float(partId % 3) * 0.05, 0.0, 1.0));
  }
  if (kid == 16) { // F27 kdesign_bento_block: modular bento rules + kinetic diagonal cells + 4-level poster fill
    vec3 kInk = uRamp[0];
    if (!inside) {
      vec2 uv = px / max(uResolution, vec2(1.0));
      int ci = uv.x < 0.38 ? 0 : (uv.x < 0.62 ? 1 : 2);
      int cj = uv.y < 0.27 ? 0 : (uv.y < 0.71 ? 1 : 2);
      bool ruleX = abs(px.x - 0.38 * uResolution.x) < 1.0 || abs(px.x - 0.62 * uResolution.x) < 1.0;
      bool ruleY = abs(px.y - 0.27 * uResolution.y) < 1.0 || abs(px.y - 0.71 * uResolution.y) < 1.0;
      if (ruleX || ruleY) return kInk;
      float pick = floor(hash01(vec2(float(ci), float(cj)), 27.0) * 5.0);
      vec3 fill = pick < 0.5 ? bg : mix(bg, sampleRamp(clamp(pick * 0.25, 0.0, 1.0)), 0.38);
      bool stripe = ((ci + cj) & 1) == 1 && mod(dpx.x + dpx.y, 10.0) < 3.0;
      return stripe ? mix(fill, kInk, 0.18) : fill;
    }
    if (isAccent) return accent;
    if (rim > 0.70 || edgeMag > 0.55) return kInk;
    return sampleRamp(0.20 + (floor(clamp(cLuma, 0.0, 0.999) * 4.0) / 3.0) * 0.80);
  }
  if (kid == 17) { // D20 cad_blueprint_iso: orthographic indigo blueprint grid + section hatch caps + cyan wireframe
    const vec3 CYAN = vec3(0.220, 0.949, 1.0);
    if (!inside) {
      float gMaj = (mod(dpx.x, 48.0) < 1.0 || mod(dpx.y, 48.0) < 1.0) ? 0.24
        : ((mod(dpx.x, 12.0) < 1.0 || mod(dpx.y, 12.0) < 1.0) ? 0.09 : 0.0);
      return mix(vec3(0.027, 0.043, 0.094), vec3(0.110, 0.282, 0.518), clamp(gMaj + gridLine, 0.0, 1.0));
    }
    if (isAccent) return vec3(1.0, 0.231, 0.184);
    float secHatch = abs(fract((objPos.x + objPos.y) * 16.0) - 0.5) < 0.12 ? 0.35 : 0.0;
    return mix(vec3(0.055, 0.149, 0.290), CYAN, clamp(0.22 + rim * 0.68 + edgeMag * 0.45 + secHatch, 0.0, 1.0));
  }
  if (kid == 18) { // D19 sakuga_impact_strobe: radial speed lines + stark black/white/vermilion impact genga
    const vec3 VERM = vec3(1.0, 0.231, 0.184);
    if (isAccent) return VERM;
    vec2 dc = px - uResolution * 0.5;
    float ang = atan(dc.y, dc.x);
    float ray = sin(ang * 48.0 + hash01(vec2(floor((ang + 3.14159265) * 24.0), 1.0), 77.0) * 2.5);
    if (!inside) return ray > 0.86 ? vec3(0.957, 0.937, 0.902) : vec3(0.020, 0.020, 0.027);
    return rim > 0.52 ? VERM : ((cLuma > 0.42 || ray > 0.45) ? vec3(1.0) : vec3(0.020, 0.020, 0.027));
  }
  if (kid == 19) { // F29 hyperbloom_prism_rib: 10px vertical fluted-glass chromatic refraction + warm halation
    float slope = sin(fract(dpx.x / 10.0) * 6.2831853);
    if (!inside) {
      float streak = 0.5 + 0.5 * sin(dpx.x * 0.21);
      vec3 base = mix(bg, sampleRamp(0.25), streak * 0.22 + slope * 0.04);
      return mix(base, accent, clamp(edgeMag * 1.2, 0.0, 0.62));
    }
    if (isAccent) return accent;
    float disp = 0.088 * slope;
    float t = clamp(cLuma + slope * 0.08, 0.0, 1.0);
    vec3 refr = vec3(sampleRamp(t + disp).r, sampleRamp(t).g, sampleRamp(t - disp).b);
    return mix(refr, accent, clamp((cLuma - 0.70) * 1.6, 0.0, 1.0) * 0.5 + rim * 0.22);
  }
  if (kid == 20) { // C15 xray_4pass: two-sided Beer-Lambert translucent thickness + normal-isoline X-ray
    if (!inside && gxSample.b <= 0.005) return mix(bg, accent, gridLine * 0.45);
    if (inside && rim > 0.68) return vec3(1.0);
    vec3 nVis = vec3(nMacro.x * 0.5 + 0.5, nMacro.y * 0.5 + 0.5, nMacro.z * 0.5 + 0.5);
    float beer = 1.0 - exp(-(gxSample.r * 2.4 + gxSample.g * 2.2 + (1.0 - nMacro.z) * 0.55));
    float iso = abs(fract(objPos.z * 14.0) - 0.5) < 0.09 ? 0.35 : 0.0;
    return clamp(mix(nVis * 0.88 + vec3(0.08, 0.08, 0.12), accent, beer * 0.45 + iso), 0.0, 1.0);
  }
  if (kid == 21) { // F32 spark_ridge_shimmer: radial gold rays + sculpted marble veins + cyan/emerald/gold ridge comets
    const vec3 GOLD = vec3(0.949, 0.741, 0.247);
    const vec3 CYAN = vec3(0.220, 0.949, 1.0);
    const vec3 EMER = vec3(0.067, 0.659, 0.416);
    if (!inside) {
      vec2 dc = px - uResolution * 0.5;
      float ang = atan(dc.y, dc.x);
      float ray = sin(ang * 36.0 + length(dc) * 0.04);
      vec3 base = mix(bg, GOLD, ray > 0.93 ? 0.32 : 0.0);
      return mix(base, CYAN, clamp(edgeMag * 1.4, 0.0, 0.70));
    }
    if (isAccent) return accent;
    float vein = abs(sin((objPos.x * 5.0 + objPos.y * 3.0 + objPos.z * 4.0) * 3.14159));
    vec3 marble = sampleRamp(clamp(cLuma * 1.1 - (vein < 0.08 ? 0.25 : 0.0), 0.0, 1.0));
    float d = (1.0 - nMacro.z) * 9.0 + objPos.y * 6.0;
    int band = int(mod(floor(d), 3.0));
    vec3 sparkCol = band == 0 ? CYAN : (band == 1 ? EMER : GOLD);
    float glow = abs(fract(d) - 0.5) < 0.09 ? 0.75 : (rim > 0.55 ? 0.60 : 0.0);
    return mix(marble, sparkCol, glow);
  }
  if (kid == 22) { // A05 silver_starburst: hot-foil metallic grazing sheen + 4-point star-glint cross flare
    ivec2 lm = ivec2(ipx.x & 7, ipx.y & 7);
    bool flareArm = lm.y == 3 || (lm.x == 3 && abs(lm.y - 3) <= 2);
    if (inside && cLuma > 0.84 && flareArm) return (lm.x == 3 && lm.y == 3) ? vec3(1.0) : accent;
    if (!inside) return mix(bg, accent, gridLine * 0.20);
    if (isAccent) return accent;
    float sheen = 1.0 - max(0.0, nShaded.z);
    return sampleRamp(clamp(cLuma * 0.55 + sheen * 0.55 + rim * 0.18, 0.0, 1.0));
  }
  if (kid == 23) { // C13 causal_datamosh: 8x8 macroblock slice-tear & chromatic motion offset
    if (!inside) return mix(bg, accent, gridLine * 0.28);
    if (isAccent) return accent;
    float band = floor(dpx.y / 8.0);
    float tear = mod(band, 7.0) < 1.0 ? 0.35 : 0.0;
    float mosh = hash01(vec2(floor(dpx.x / 8.0), band), 13.0) * 0.16;
    return sampleRamp(clamp(cLuma + tear + mosh - 0.08, 0.0, 1.0));
  }
  if (kid == 24) { // C12 quadtree_reticle: localized 16px / 8px [+] target-acquisition reticle cells
    const vec3 CYAN = vec3(0.220, 0.949, 1.0);
    float cell = (inside && (rim > 0.35 || isAccent)) ? 8.0 : 16.0;
    vec2 loc = mod(dpx, cell);
    bool border = loc.x < 1.0 || loc.y < 1.0;
    float mid = floor(cell * 0.5);
    bool cross = (abs(loc.x - mid) < 0.5 && abs(loc.y - mid) <= 2.0) || (abs(loc.y - mid) < 0.5 && abs(loc.x - mid) <= 2.0);
    if (!inside) return mix(vec3(0.027, 0.031, 0.047), CYAN, (cross && cell > 12.0) ? 0.16 : (border ? 0.06 : 0.0));
    if (isAccent) return vec3(1.0, 0.231, 0.184);
    if (border) return vec3(0.125, 0.322, 0.439);
    return cross ? CYAN : sampleRamp(clamp(cLuma * 0.75, 0.0, 1.0));
  }
  if (kid == 25) { // E21 webcore_cutout_collage: archival mat checkerboard + white cutout border + bit-depth posterize
    if (!inside) {
      float tile = float(((ipx.x >> 4) + (ipx.y >> 4)) & 1);
      return mix(bg, vec3(1.0), tile * 0.07 + gridLine * 0.20);
    }
    if (rim > 0.70) return vec3(1.0);
    if (isAccent) return accent;
    vec3 src = sampleRamp(clamp(cLuma * 0.90 + float(partId % 3) * 0.12, 0.0, 1.0));
    float steps = max(2.0, 5.0 - float(partId % 3));
    return floor(src * steps + 0.5) / steps;
  }
  if (kid == 26) { // A02 y2k_lcd_scan: solarized Y2K translucent LCD bezel + dual-tone scan grid
    if (!inside) return mix(bg, accent, gridLine * 0.25 + (mod(ipx.y, 3.0) < 1.0 ? 0.06 : 0.0));
    if (isAccent) return accent;
    float solar = abs(cLuma * 2.0 - 1.0);
    float scan = mod(ipx.y, 2.0) < 1.0 ? 1.08 : 0.84;
    float sub = mod(ipx.x, 3.0) < 1.0 ? 1.04 : 0.96;
    return clamp(sampleRamp(clamp(mix(cLuma, solar, 0.55) * scan * sub, 0.0, 1.0)) + accent * rim * 0.35, 0.0, 1.0);
  }
  if (kid == 27) { // A03 phosphor_grain: haunted phosphor photobash + heavy film grain + green-cyan decay bloom
    float g = (hash01(floor(dpx * 0.75), 31.0) - 0.5) * 0.24;
    if (!inside) return clamp(bg + vec3(g * 0.25) + accent * gridLine * 0.14, 0.0, 1.0);
    if (isAccent) return accent;
    float phos = clamp(cLuma * 0.95 + g + rim * 0.42, 0.0, 1.0);
    return mix(sampleRamp(phos), accent, smoothstep(0.72, 0.98, phos) * 0.55);
  }
  if (kid == 28) { // A04 punk_halftone: torn vermilion xerox zine (coarse 45-deg photocopy dots + jagged ink edge)
    if (!inside) return mix(bg, ink, hash01(floor(dpx * 0.5), 44.0) > 0.965 ? 0.35 : 0.0);
    if (rim > 0.56 || edgeMag > 0.52) return ink;
    if (isAccent) return accent;
    float cell = max(4.0, 7.0 * cellScale);
    vec2 r = vec2(dpx.x * 0.7071 - dpx.y * 0.7071, dpx.x * 0.7071 + dpx.y * 0.7071) / cell;
    float d = length(fract(r) - 0.5) * 1.414;
    float xerox = clamp(cLuma * 1.15 - 0.08 + (hash01(floor(r), 47.0) - 0.5) * 0.12, 0.0, 1.0);
    return d < (1.0 - xerox) * 0.95 ? (xerox < 0.36 ? ink : accent) : bg;
  }
  if (kid == 29) { // C14 crt_aperture_grille: RGB phosphor triad sub-columns + dark scanlines + bloom
    int col = int(mod(floor(ipx.x), 3.0));
    vec3 triad = col == 0 ? vec3(1.18, 0.42, 0.42) : (col == 1 ? vec3(0.42, 1.18, 0.42) : vec3(0.42, 0.42, 1.18));
    float scan = mod(floor(ipx.y), 3.0) < 1.0 ? 0.58 : 1.06;
    if (!inside) return bg * scan * 0.92;
    vec3 base = isAccent ? accent : sampleRamp(clamp(cLuma + rim * 0.25, 0.0, 1.0));
    return clamp(base * triad * scan + base * 0.18, 0.0, 1.0);
  }
  if (kid == 30) { // D17 affine_rgb555_dither: 32-bit 4x4 ordered Bayer + 5-bit RGB555 color quantizer + crisp pixel snap
    vec3 raw = inside ? (isAccent ? accent : sampleRamp(clamp(cLuma + (BAYER4[matIdx(ipx)] - 0.5) * 0.24, 0.0, 1.0))) : bg;
    float d = (BAYER4[matIdx(ipx)] - 0.5) * (1.0 / 31.0);
    return floor(clamp(raw + d, 0.0, 1.0) * 31.0 + 0.5) / 31.0;
  }
  if (kid == 31) { // E22 liminal_jpeg_monolith: 8x8 DCT block quantization + 2003 digicam flash falloff
    vec2 blk = floor(dpx / 8.0) * 8.0;
    float qLuma = clamp(floor((cLuma + (hash01(blk, 22.0) - 0.5) * 0.08) * 10.0) / 10.0, 0.0, 1.0);
    float flash = exp(-length(vUv - 0.5) * 1.45);
    if (!inside) return clamp(bg * (0.65 + 0.45 * flash) + (hash01(blk, 23.0) - 0.5) * 0.04, 0.0, 1.0);
    if (isAccent) return accent;
    return clamp(sampleRamp(clamp(qLuma * (0.72 + 0.52 * flash), 0.0, 1.0)), 0.0, 1.0);
  }
  if (kid == 32) { // E24 chalk_tooth_biolum: dark chalkboard tooth + bioluminescent cyan/emerald edge stipple
    float tooth = hash01(floor(dpx * 0.5), 24.0);
    if (!inside) return bg * (0.88 + tooth * 0.18);
    if (isAccent) return accent;
    float prob = clamp(pow(clamp(cLuma, 0.0, 1.0), 1.15) * 0.92 + rim * 0.55, 0.0, 1.0);
    vec3 chalk = mix(sampleRamp(cLuma), accent, smoothstep(0.45, 0.9, rim));
    return tooth < prob ? chalk : bg;
  }
  if (kid == 33) { // F26 acidwave_mercury_grid: liquid mercury environment reflection + perspective rave grid floor
    if (!inside) {
      float perspY = max(0.08, vUv.y - 0.35);
      float gxL = abs(fract((vUv.x - 0.5) / perspY * 2.5) - 0.5);
      float gyL = abs(fract(1.2 / perspY) - 0.5);
      float rave = vUv.y > 0.42 && (gxL > 0.46 || gyL > 0.46) ? 0.55 : 0.0;
      return mix(bg, accent, max(gridLine * 0.2, rave));
    }
    if (isAccent) return accent;
    vec3 rDir = reflect(vec3(0.0, 0.0, -1.0), nShaded);
    float wave = 0.5 + 0.5 * sin(rDir.x * 9.0 + objPos.y * 8.0 + sin(rDir.y * 7.0) * 1.4);
    vec3 merc = sampleRamp(clamp(mix(cLuma, wave, 0.65) + rim * 0.35, 0.0, 1.0));
    return mix(merc, accent, smoothstep(0.65, 0.95, rim) * 0.65);
  }

  if (!inside) return mix(bg, accent, gridLine * 0.45);
  if (uChrome3d > 0.5) return a01Chrome(nShaded, rim, isAccent, shadowMask, accent);
  if (isAccent) return accent;
  return sampleRamp(clamp(cLuma + (BAYER4[matIdx(ipx)] - 0.5) * 0.18 + linearDepth * 0.02, 0.0, 1.0));
}

void main() {
  vec2 tx = 1.0 / max(uResolution, vec2(1.0));
  // Shared Surface Prelude: top-down pixel coordinates matching CPU (x + 0.5, y + 0.5).
  vec2 ipx = vec2(gl_FragCoord.x, uResolution.y - gl_FragCoord.y);
  vec2 uvTop = ipx / max(uResolution, vec2(1.0));

  vec4 gd = texture(uGDiffuse, vUv), gn = texture(uGNormal, vUv);
  vec4 gm = texture(uGMeta, vUv), gx = texture(uGXray, vUv);
  vec4 go = texture(uGObjPos, vUv);
  bool inside = gd.a > 0.5;

  // Macro normal stays pure for outlines, creases, and hatch tangent rules.
  vec3 nMacro = inside ? normalize(gn.xyz * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);
  if (inside && nMacro.z < 0.0) nMacro = -nMacro;

  float cavityAO = 1.0;
  vec3 nShaded = nMacro;
  if (inside && uReliefStrength > 0.0) {
    vec4 rel = texture(uReliefTex, fract(ipx / 64.0));
    nShaded = blendNormalsRnm(nMacro, rel.rg * 2.0 - 1.0, uReliefStrength);
    cavityAO = mix(1.0, rel.b, clamp(uReliefStrength, 0.0, 1.0));
  }

  int partId = int(floor(gm.r * 255.0 + 0.5));
  float linearDepth = gm.g + gm.b / 255.0, shadowMask = gm.a;

  // One-sided same-part gObjPos neighbor derivatives (FBO +X is right, -Y is top-down +Y).
  vec3 objPos = go.xyz;
  vec3 dObjDx = vec3(0.0), dObjDy = vec3(0.0);
  if (inside) {
    vec2 uvR = vUv + vec2(tx.x, 0.0), uvL = vUv - vec2(tx.x, 0.0);
    vec2 uvDn = vUv - vec2(0.0, tx.y), uvUp = vUv + vec2(0.0, tx.y);
    bool okR = texture(uGDiffuse, uvR).a > 0.5 && int(floor(texture(uGMeta, uvR).r * 255.0 + 0.5)) == partId;
    bool okL = texture(uGDiffuse, uvL).a > 0.5 && int(floor(texture(uGMeta, uvL).r * 255.0 + 0.5)) == partId;
    bool okDn = texture(uGDiffuse, uvDn).a > 0.5 && int(floor(texture(uGMeta, uvDn).r * 255.0 + 0.5)) == partId;
    bool okUp = texture(uGDiffuse, uvUp).a > 0.5 && int(floor(texture(uGMeta, uvUp).r * 255.0 + 0.5)) == partId;
    if (okR) dObjDx = texture(uGObjPos, uvR).xyz - objPos;
    else if (okL) dObjDx = objPos - texture(uGObjPos, uvL).xyz;
    if (okDn) dObjDy = texture(uGObjPos, uvDn).xyz - objPos;
    else if (okUp) dObjDy = objPos - texture(uGObjPos, uvUp).xyz;
  }

  // Top-down 3x3 Sobel on luma (FBO +tx.y is top-down y-1; -tx.y is top-down y+1).
  float s00 = lumAt(vUv + vec2(-tx.x, tx.y)), s10 = lumAt(vUv + vec2(0.0, tx.y)), s20 = lumAt(vUv + vec2(tx.x, tx.y));
  float s01 = lumAt(vUv + vec2(-tx.x, 0.0)), s21 = lumAt(vUv + vec2(tx.x, 0.0));
  float s02 = lumAt(vUv + vec2(-tx.x, -tx.y)), s12 = lumAt(vUv + vec2(0.0, -tx.y)), s22 = lumAt(vUv + vec2(tx.x, -tx.y));
  float gxS = (s20 + 2.0 * s21 + s22 - s00 - 2.0 * s01 - s02) * 0.25;
  float gyS = (s02 + 2.0 * s12 + s22 - s00 - 2.0 * s10 - s20) * 0.25;
  float edgeMag = clamp(length(vec2(gxS, gyS)), 0.0, 1.0);
  float rim = inside ? clamp(max(pow(1.0 - max(0.0, nMacro.z), 2.0), edgeMag * 0.8), 0.0, 1.0) : 0.0;

  // Shared Surface Prelude: luma601(gd.rgb) * 0.6 + 0.4 * lambert + fixed [uLumaLo, uLumaHi] window.
  float lambert = inside ? max(0.0, dot(nShaded, normalize(uLightDir))) : 0.0;
  float rawLuma = inside ? clamp(luma601(gd.rgb) * 0.6 + 0.4 * lambert, 0.0, 1.0) : 0.0;
  float hiWin = max(uLumaLo + 0.05, uLumaHi);
  float leveledLuma = inside ? clamp((rawLuma - uLumaLo) / (hiWin - uLumaLo), 0.0, 1.0) : 0.0;
  float baseLuma = inside ? clamp(leveledLuma * (0.4 + 0.6 * cavityAO) * (0.35 + 0.65 * shadowMask), 0.0, 1.0) : 0.0;

  // Companion Environment Mode: 0 = dry_rag, 1 = wet_night, 2 = raking_torch
  if (inside && uEnvMode == 1) {
    vec3 Hw = normalize(normalize(uLightDir) + vec3(0.0, 0.0, 1.0));
    baseLuma = clamp(baseLuma * 0.82 + pow(max(0.0, dot(nShaded, Hw)), 16.0) * 0.34, 0.0, 1.0);
  } else if (inside && uEnvMode == 2) {
    vec2 rTd = uHasTorch > 0.5 ? (uTorchUV - uvTop) : vec2(-0.88, -0.26);
    vec3 rDir = normalize(vec3(rTd.x, -rTd.y, uHasTorch > 0.5 ? 0.28 : 0.40));
    float rAtt = uHasTorch > 0.5 ? (1.0 / (1.0 + dot(rTd, rTd) * 3.2)) : 1.0;
    baseLuma = clamp(baseLuma * 0.44 + pow(max(0.0, dot(nShaded, rDir)), 1.35) * 0.86 * rAtt, 0.0, 1.0);
  }

  float torchLuma = baseLuma;
  if (uHasTorch > 0.5 && inside) {
    vec2 td = uTorchUV - uvTop;
    vec3 tDir = normalize(vec3(td.x, -td.y, 0.35));
    torchLuma = clamp(baseLuma * 0.72 + max(0.0, dot(nShaded, tDir)) / (1.0 + dot(td, td) * 5.0) * 0.85, 0.0, 1.0);
  }

  int passMode = uPassMode, kernelId = uKernelId;
  vec3 bg = uBgColor, ink = uInkColor, accent = uAccentColor;
  float cellScale = uCellScale, contrast = uContrast, inv = uInvert, gridOp = uGridOpacity;
  bool portalBorder = false, portalTitlebar = false;
  vec2 fboPx = vUv * uResolution;

  for (int i = 0; i < 8; i++) {
    if (i >= uPortalCount) break;
    vec4 r = uPortalRects[i];
    ivec4 pm = uPortalMeta[i];
    bool hit = false, border = false, title = false;
    if (pm.x == 0) {
      hit = vUv.x >= r.x && vUv.x <= r.x + r.z && vUv.y >= r.y && vUv.y <= r.y + r.w;
      if (hit) { vec2 dp = min(fboPx - r.xy * uResolution, (r.xy + r.zw) * uResolution - fboPx); border = min(dp.x, dp.y) < 1.5; }
    } else if (pm.x == 1) {
      float rad = min(r.z * uResolution.x, r.w * uResolution.y) * 0.5;
      float d = length(fboPx - (r.xy + r.zw * 0.5) * uResolution);
      hit = d <= rad; border = abs(d - rad) < 1.5;
    } else if (pm.x == 2) {
      float sx = r.x + r.z * 0.5;
      hit = vUv.x >= sx; border = abs(fboPx.x - sx * uResolution.x) < 1.5;
    } else {
      hit = vUv.x >= r.x && vUv.x <= r.x + r.z && vUv.y >= r.y && vUv.y <= r.y + r.w;
      if (hit) {
        float topPx = (r.y + r.w) * uResolution.y;
        float tH = min(max(16.0, uResolution.x * 0.036), r.w * uResolution.y * 0.35);
        title = fboPx.y >= topPx - tH;
        vec2 dp = min(fboPx - r.xy * uResolution, (r.xy + r.zw) * uResolution - fboPx);
        border = min(dp.x, dp.y) < 1.5 || abs(fboPx.y - (topPx - tH)) < 1.0;
      }
    }
    if (hit) {
      passMode = pm.y; kernelId = pm.z; inv = float(pm.w);
      cellScale = uPortalParams[i].x; contrast = uPortalParams[i].y; gridOp = uPortalParams[i].z;
      bg = uPortalBg[i]; ink = uPortalInk[i]; accent = uPortalAccent[i];
      portalBorder = border; portalTitlebar = title;
    }
  }

  vec3 outRgb;
  if (portalTitlebar) outRgb = portalBorder ? vec3(0.11, 0.145, 0.25) : vec3(0.957, 0.965, 0.988);
  else if (portalBorder) outRgb = ink;
  else if (passMode == 1) {
    vec2 cellUv = fract(ipx / vec2(max(2.0, 6.0 * cellScale), max(3.0, 10.0 * cellScale)));
    int slot = 6;
    if (inside) {
      float v = clamp(torchLuma * contrast + rim * 0.22, 0.0, 1.0);
      if (edgeMag > 0.45 && v < 0.85) slot = abs(gxS) > abs(gyS) * 1.4 ? 3 : (abs(gyS) > abs(gxS) * 1.4 ? 2 : (gxS * gyS >= 0.0 ? 1 : 0));
      else slot = 6 + min(9, int(floor(v * 9.99)));
    }
    outRgb = sampleAsciiGlyph(slot, cellUv) > 0.5 ? (partId == 4 ? accent : ink) : bg;
  } else if (passMode == 2) {
    float dens = gx.r * 4.5 + (inside ? (1.0 - nMacro.z) * 0.65 : 0.0), thick = gx.g * 3.5, hits = gx.b * 32.0;
    float trans = 1.0 - exp(-(dens * 0.52 + thick * 0.65) * contrast), gs = max(4.0, 32.0 * cellScale);
    vec3 base = (mod(ipx.x, gs) < 1.0 || mod(ipx.y, gs) < 1.0) ? mix(bg, accent, gridOp * 0.3) : bg;
    outRgb = (hits <= 0.1 && !inside) ? base : mix(mix(base, accent, trans), ink, clamp(max(0.0, hits - 2.0) * 0.35 * trans + rim * 0.35, 0.0, 1.0));
  } else if (passMode == 3) {
    outRgb = inside ? mix(bg, ink, clamp(max(rim, edgeMag * contrast), 0.08, 1.0)) : bg;
  } else if (passMode == 4) {
    if (!inside) outRgb = bg * (1.0 - 0.65 * uvTop.y);
    else {
      float a = 0.14 + 0.72 * clamp(0.5 + (max(0.0, dot(nShaded, normalize(uLightDir))) - 0.5) * contrast, 0.0, 1.0);
      outRgb = vec3(0.93, 0.91, 0.87) * a + ink * (pow(1.0 - max(0.0, nMacro.z), 2.0) * 0.55);
    }
  } else {
    outRgb = evalCartridge(kernelId, ipx, vUv, inside, nMacro, nShaded, baseLuma, torchLuma, rim, edgeMag,
      vec2(gxS, gyS), partId, linearDepth, shadowMask, objPos, dObjDx, dObjDy, gx, bg, ink, accent,
      cellScale, contrast, gridOp);
  }

  if (uEnvMode == 1) {
    if (!inside && uvTop.y > 0.76) {
      float pud = ((uvTop.y - 0.76) / 0.24) * 0.16;
      outRgb = outRgb * vec3(0.88, 0.92, 1.04) + vec3(0.07, 0.165, 0.267) * pud;
    } else if (inside) {
      float cool = (1.0 - baseLuma) * 0.14;
      outRgb = mix(outRgb, vec3(0.07, 0.157, 0.29), cool * 0.5);
    }
  } else if (uEnvMode == 2 && inside) {
    float warm = exp(-(1.0 - baseLuma) * 2.2) * 0.12;
    outRgb = vec3(mix(outRgb.r, 1.0, warm), mix(outRgb.g, 0.77, warm * 0.7), outRgb.b * (1.0 - warm * 0.45));
  }

  if (inv > 0.5) outRgb = 1.0 - outRgb;
  fragColor = vec4(clamp(outRgb, 0.0, 1.0), 1.0);
}`;
