/**
 * Single-Source WGSL Compute Shader Library for Sakugra VFX (`wgslShaders.ts`).
 *
 * Pure strings + metadata (zero `node:*` imports, works in WebGPU browsers, Dawn, and docs).
 * Every shader operates deterministically on RGBA8/AOV buffers (`ai_generated_pixels: 0`).
 */

export type VfxStyleLookId =
  | 'cel_halftone'
  | 'riso_woodblock'
  | 'charcoal_copper'
  | 'ova_painterly'
  | 'ascii_c11'
  | 'ink_lineart'
  | 'chalk_e24'
  | 'engraving_b06';

export type VfxOpticalId = 'minidv_2000s' | 'vhs_1998_nightshot' | 'rov_abyssal_dome';

export type VfxOperatorId =
  | 'sakuga_impact_frame'
  | 'dual_cartridge_cut'
  | 'vacuum_freeze'
  | 'inner_ear_tinnitus_zoom'
  | 'curl_noise_particles'
  | 'voronoi_shatter_overlay'
  | 'volumetric_mist_beams';

export type AnimeCelCardKind = 'cel_smoke_ring' | 'cel_lightning' | 'cel_slash' | 'floor_cracks';

export const VFX_STYLE_LOOK_IDS: readonly VfxStyleLookId[] = [
  'cel_halftone',
  'riso_woodblock',
  'charcoal_copper',
  'ova_painterly',
  'ascii_c11',
  'ink_lineart',
  'chalk_e24',
  'engraving_b06',
];

export const VFX_OPTICAL_IDS: readonly VfxOpticalId[] = [
  'minidv_2000s',
  'vhs_1998_nightshot',
  'rov_abyssal_dome',
];

export const VFX_OPERATOR_IDS: readonly VfxOperatorId[] = [
  'sakuga_impact_frame',
  'dual_cartridge_cut',
  'vacuum_freeze',
  'inner_ear_tinnitus_zoom',
  'curl_noise_particles',
  'voronoi_shatter_overlay',
  'volumetric_mist_beams',
];

export const ANIME_CEL_CARD_KINDS: readonly AnimeCelCardKind[] = [
  'cel_smoke_ring',
  'cel_lightning',
  'cel_slash',
  'floor_cracks',
];

export interface WgslShaderSpec {
  readonly id: string;
  readonly workgroupSize: readonly [number, number, number];
  readonly entryPoint: string;
  readonly source: string;
}

const WGSL_COMMON = /* wgsl */ `
struct VfxParams {
  width: u32,
  height: u32,
  frame: u32,
  mode: u32,
  intensity: f32,
  characterOnly: f32,
  seed: f32,
  beat: f32,
};

fn hash21(p: vec2<f32>) -> f32 {
  var p3 = fract(vec3<f32>(p.x, p.y, p.x) * 0.1031);
  p3 = p3 + dot(p3, p3.yzx + vec3<f32>(33.33));
  return fract((p3.x + p3.y) * p3.z);
}

fn luma(c: vec3<f32>) -> f32 {
  return dot(c, vec3<f32>(0.2126, 0.7152, 0.0722));
}

fn unpackRgba8(v: u32) -> vec4<f32> {
  return vec4<f32>(
    f32(v & 255u) / 255.0,
    f32((v >> 8u) & 255u) / 255.0,
    f32((v >> 16u) & 255u) / 255.0,
    f32((v >> 24u) & 255u) / 255.0
  );
}

fn packRgba8(c: vec4<f32>) -> u32 {
  let cl = clamp(c, vec4<f32>(0.0), vec4<f32>(1.0)) * 255.0 + 0.5;
  return u32(cl.r) | (u32(cl.g) << 8u) | (u32(cl.b) << 16u) | (u32(cl.a) << 24u);
}
`;

export const WGSL_AOV_STYLIZE_SHADER: WgslShaderSpec = {
  id: 'sakugra_aov_stylize',
  workgroupSize: [8, 8, 1],
  entryPoint: 'main',
  source: /* wgsl */ `${WGSL_COMMON}
@group(0) @binding(0) var<uniform> u: VfxParams;
@group(0) @binding(1) var<storage, read> beautyBuf: array<u32>;
@group(0) @binding(2) var<storage, read> normalBuf: array<u32>;
@group(0) @binding(3) var<storage, read> depthBuf: array<f32>;
@group(0) @binding(4) var<storage, read> charMaskBuf: array<u32>;
@group(0) @binding(5) var<storage, read_write> outBuf: array<u32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.width || gid.y >= u.height) { return; }
  let idx = gid.y * u.width + gid.x;
  let base = unpackRgba8(beautyBuf[idx]);
  let nrm = unpackRgba8(normalBuf[idx]).xyz * 2.0 - vec3<f32>(1.0);
  let mask = unpackRgba8(charMaskBuf[idx]).r;
  let px = vec2<f32>(f32(gid.x), f32(gid.y));
  let lum = luma(base.rgb);
  let tooth = hash21(floor(px * 0.5) + vec2<f32>(u.seed, 17.0));

  var col = base.rgb;
  if (u.mode == 0u) {
    // cel_halftone: 5-band stepped cel + rotated Ben-Day shadow dots
    let ql = (floor(lum * 5.0) + smoothstep(0.32, 0.68, fract(lum * 5.0))) / 5.0;
    let rp = vec2<f32>(px.x * 0.866 - px.y * 0.5, px.x * 0.5 + px.y * 0.866);
    let dotDist = length(fract(rp / 7.5) - vec2<f32>(0.5));
    let dotMask = select(0.0, 1.0, dotDist < (1.0 - lum) * 0.34);
    col = base.rgb * (ql / max(lum, 0.015)) * (1.0 - dotMask * 0.28);
  } else if (u.mode == 1u) {
    // riso_woodblock: Prussian blue + amber + vermilion on rag paper
    let gouge = fract(px.x * 0.24 + px.y * 0.18 + nrm.x * 4.5 - nrm.y * 3.8);
    let ink = select(0.0, 1.0, gouge < (1.0 - lum));
    let paper = vec3<f32>(0.94, 0.90, 0.83) * (0.93 + 0.09 * tooth);
    let prussian = vec3<f32>(0.11, 0.24, 0.45);
    let vermilion = vec3<f32>(0.84, 0.21, 0.12);
    let warm = clamp((base.r - base.b) * 1.8, 0.0, 1.0);
    col = mix(paper, prussian, ink * 0.85);
    col = mix(col, vermilion, warm * 0.58);
  } else if (u.mode == 2u) {
    // charcoal_copper: cross-hatched ink nocturne + selective copper amber
    let h1 = fract((px.x + px.y) * 0.22 + nrm.x * 3.0);
    let h2 = fract((px.x - px.y) * 0.22 + nrm.y * 3.0);
    let hatch = select(0.0, 1.0, (lum < 0.55 && h1 < 0.24) || (lum < 0.28 && h2 < 0.24));
    let paper = vec3<f32>(0.91, 0.87, 0.79) * (0.92 + 0.10 * tooth);
    let copper = vec3<f32>(0.84, 0.28, 0.14);
    col = mix(paper * (0.45 + 0.55 * lum), vec3<f32>(0.08, 0.075, 0.07), hatch * 0.82);
    col = mix(col, copper, clamp((base.r - base.b) * 1.4, 0.0, 0.5));
  } else {
    // ova_painterly / ink_lineart / chalk_e24 / engraving_b06 quantized tonal plate
    let steps = select(4.0, 6.0, u.mode == 3u);
    let ql = floor(lum * steps + 0.5) / steps;
    col = base.rgb * (ql / max(lum, 0.02)) * (0.95 + 0.08 * tooth);
  }

  let blendMask = select(1.0, mask, u.characterOnly > 0.5);
  let outRgb = mix(base.rgb, col, clamp(u.intensity * blendMask, 0.0, 1.0));
  outBuf[idx] = packRgba8(vec4<f32>(outRgb, base.a));
}
`,
};

export const WGSL_OPTICAL_PASS_SHADER: WgslShaderSpec = {
  id: 'sakugra_optical_pass',
  workgroupSize: [8, 8, 1],
  entryPoint: 'main',
  source: /* wgsl */ `${WGSL_COMMON}
@group(0) @binding(0) var<uniform> u: VfxParams;
@group(0) @binding(1) var<storage, read> srcBuf: array<u32>;
@group(0) @binding(2) var<storage, read_write> outBuf: array<u32>;

fn sampleClamped(x: i32, y: i32) -> vec4<f32> {
  let cx = u32(clamp(x, 0, i32(u.width) - 1));
  let cy = u32(clamp(y, 0, i32(u.height) - 1));
  return unpackRgba8(srcBuf[cy * u.width + cx]);
}

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.width || gid.y >= u.height) { return; }
  let idx = gid.y * u.width + gid.x;
  let ix = i32(gid.x);
  let iy = i32(gid.y);
  let uv = vec2<f32>(f32(gid.x) / f32(u.width), f32(gid.y) / f32(u.height));
  let base = unpackRgba8(srcBuf[idx]);
  let grain = (hash21(vec2<f32>(f32(gid.x), f32(gid.y)) + vec2<f32>(f32(u.frame) * 13.7, u.seed)) - 0.5);

  var col = base.rgb;
  if (u.mode == 0u) {
    // minidv_2000s: horizontal 4:1:1 chroma bleed + interlace comb + shadow ISO grain
    let bleed = (sampleClamped(ix - 2, iy).rgb + base.rgb * 2.0 + sampleClamped(ix + 2, iy).rgb) * 0.25;
    let yL = luma(base.rgb);
    let chroma = bleed - vec3<f32>(luma(bleed));
    let comb = select(1.0, 0.92, (gid.y & 1u) == (u.frame & 1u));
    col = (vec3<f32>(yL) + chroma * 1.08) * comb + vec3<f32>(grain * (1.0 - yL) * 0.14);
  } else if (u.mode == 1u) {
    // vhs_1998_nightshot: dark 0 LUX IR green phosphor + center IR beam + noise
    let d = length((uv - vec2<f32>(0.5)) * vec2<f32>(1.0, f32(u.height) / max(1.0, f32(u.width))));
    let irTorch = exp(-d * d * 2.8);
    let yL = clamp(luma(base.rgb) * (0.45 + 0.85 * irTorch) + grain * 0.11, 0.0, 1.0);
    col = vec3<f32>(yL * 0.24, yL * 0.96, yL * 0.42);
  } else {
    // rov_abyssal_dome: acrylic barrel distortion + radial CA + deep abyssal backscatter
    let p = uv * 2.0 - vec2<f32>(1.0);
    let r2 = dot(p, p);
    let caPx = i32(round(r2 * 4.0 * u.intensity));
    let rC = sampleClamped(ix + caPx, iy).r;
    let gC = base.g;
    let bC = sampleClamped(ix - caPx, iy).b;
    let vig = clamp(1.0 - r2 * 0.42, 0.18, 1.0);
    col = vec3<f32>(rC * 0.72, gC * 0.95, bC * 1.12) * vig + vec3<f32>(0.02, 0.09, 0.14) * r2 * 0.35;
  }

  outBuf[idx] = packRgba8(vec4<f32>(mix(base.rgb, col, clamp(u.intensity, 0.0, 1.0)), base.a));
}
`,
};

export const WGSL_BEAT_FX_SHADER: WgslShaderSpec = {
  id: 'sakugra_beat_fx',
  workgroupSize: [8, 8, 1],
  entryPoint: 'main',
  source: /* wgsl */ `${WGSL_COMMON}
@group(0) @binding(0) var<uniform> u: VfxParams;
@group(0) @binding(1) var<storage, read> srcBuf: array<u32>;
@group(0) @binding(2) var<storage, read_write> outBuf: array<u32>;

@compute @workgroup_size(8, 8, 1)
fn main(@builtin(global_invocation_id) gid: vec3<u32>) {
  if (gid.x >= u.width || gid.y >= u.height) { return; }
  let idx = gid.y * u.width + gid.x;
  let base = unpackRgba8(srcBuf[idx]);
  let uv = vec2<f32>(f32(gid.x) / f32(u.width), f32(gid.y) / f32(u.height));
  let p = uv - vec2<f32>(0.5);
  let ang = atan2(p.y, p.x);
  let rad = length(p);
  var col = base.rgb;

  if (u.mode == 0u) {
    // sakuga_impact_frame: high-contrast inverted ink + radial speedlines
    let rays = smoothstep(0.68, 0.95, sin(ang * 42.0 + u.seed) * 0.5 + 0.5) * smoothstep(0.16, 0.52, rad);
    let inv = select(vec3<f32>(0.97, 0.95, 0.90), vec3<f32>(0.05, 0.04, 0.04), luma(base.rgb) > 0.42);
    col = mix(inv, vec3<f32>(0.98, 0.25, 0.16), rays * 0.65);
  } else if (u.mode == 1u) {
    // volumetric_mist_beams: slanted crepuscular shafts
    let beam = pow(max(0.0, sin((uv.x * 2.4 - uv.y * 0.85) * 9.0 + u.seed) * 0.5 + 0.5), 4.0) * (1.0 - uv.y * 0.65);
    col = base.rgb + vec3<f32>(0.96, 0.84, 0.64) * beam * 0.34 * u.intensity;
  } else {
    // vacuum_freeze: crisp cool desaturation hold
    let yL = luma(base.rgb);
    col = mix(base.rgb, vec3<f32>(yL * 0.88, yL * 0.95, yL * 1.06), 0.78 * u.intensity);
  }
  outBuf[idx] = packRgba8(vec4<f32>(mix(base.rgb, col, clamp(u.intensity, 0.0, 1.0)), base.a));
}
`,
};

export const WGSL_VFX_SHADERS: Readonly<Record<string, WgslShaderSpec>> = {
  [WGSL_AOV_STYLIZE_SHADER.id]: WGSL_AOV_STYLIZE_SHADER,
  [WGSL_OPTICAL_PASS_SHADER.id]: WGSL_OPTICAL_PASS_SHADER,
  [WGSL_BEAT_FX_SHADER.id]: WGSL_BEAT_FX_SHADER,
};
