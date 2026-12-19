/**
 * Declarative 33-Style Deterministic Cartridge Registry & Unified Pixel Kernel (`styleCartridges.ts`).
 *
 * Implements the 33 composable Zero-AI Style Cartridges across Groups A-F:
 *  - Group A: Neo-Y2K, Cybersigilism & Underground Print (1..5)
 *  - Group B: Engraving, Woodcut & Monochrome (6..10)
 *  - Group C: Breakcore, Terminal & Signal Telemetry (11..15)
 *  - Group D: Stylized 3D Raymarching, Retro & Sakuga (16..20)
 *  - Group E: Liminal, Dark-Romantic & Spatial (21..25)
 *  - Group F: Poster, Optical & Surreal (26..33, `styleCartridgesGroupF.ts`)
 *
 * Math law: only `detMath` transcendentals (`sin`, `atan2`, `exp`, `log`) plus IEEE-exact
 * `+ - * /` and `Math.sqrt`; never `Math.sin/cos/exp/pow`.
 *
 * 3 Free Open-Core Starters (`sakugra-mcp`):
 *  - `dore_engraving` (#6), `maritime_1bit_stipple` (#7), `sobel_ascii` (#11)
 * 30 Pro Studio Cartridges (`sakugra-pro`): all remaining cartridges.
 */
import * as detMath from './detMath.ts';
import * as vectorSdf from './vectorSdf.ts';
import * as cartridgeColor from './styleCartridgeColor.ts';
import { GROUP_F_CARTRIDGES, evalGroupFPixelInto, type GroupFKernelKind } from './styleCartridgesGroupF.ts';

// Module runners (vitest, vite SSR) compile every imported-binding read into a namespace getter call;
// the kernels read these once per texel, so they are pinned to module locals at load.
const { PI, TAU, atan2, exp, log, sin } = detMath;
const { smoothstep } = vectorSdf;
const { CARTRIDGE_PX, detFbm, detHash01, evalMaterialColorInto, needsMaterialColor } = cartridgeColor;
const groupFInto = evalGroupFPixelInto;

function hypot(x: number, y: number): number {
  return Math.sqrt(x * x + y * y);
}

export type StyleCartridgeGroup =
  | 'A_NEO_Y2K_PRINT'
  | 'B_ENGRAVING_MONOCHROME'
  | 'C_BREAKCORE_TELEMETRY'
  | 'D_RAYMARCH_RETRO_SAKUGA'
  | 'E_LIMINAL_DARK_SPATIAL'
  | 'F_POSTER_OPTICAL_SURREAL';

export type StyleCartridgeTier = 'free_core' | 'pro_studio';

export type DitherKernelKind =
  | 'chrome_reflection'
  | 'y2k_lcd_scan'
  | 'phosphor_grain'
  | 'punk_halftone'
  | 'silver_starburst'
  | 'dore_flow_hatch'
  | 'maritime_cluster_1bit'
  | 'linocut_chisel'
  | 'chiaroscuro_bayer'
  | 'risograph_2drum'
  | 'sobel_ascii_glyph'
  | 'quadtree_reticle'
  | 'causal_datamosh'
  | 'crt_aperture_grille'
  | 'xray_4pass'
  | 'cauchy_pbr_noir'
  | 'affine_rgb555_dither'
  | 'comic_benday_dot'
  | 'sakuga_impact_strobe'
  | 'cad_blueprint_iso'
  | 'webcore_cutout_collage'
  | 'liminal_jpeg_monolith'
  | 'sfumato_mist_portal'
  | 'chalk_tooth_biolum'
  | 'hologram_pointcloud'
  | GroupFKernelKind;

export interface StyleCartridgeSpec {
  readonly index: number;
  readonly id: string;
  readonly title: string;
  readonly shortCode: string;
  readonly group: StyleCartridgeGroup;
  readonly tier: StyleCartridgeTier;
  readonly kernel: DitherKernelKind;
  /** Hex colors without `#`, ordered darkest -> brightest, plus signature accent. */
  readonly paletteRamp: readonly string[];
  readonly accentHex: string;
  readonly bgHex: string;
  /** Declarative shader uniform preset shared by WebGL2 (`sakugra.com`) & Godot 4.7 `.gdshader`. */
  readonly glslPreset: {
    readonly cellPx: number;
    readonly edgeThreshold: number;
    readonly contrast: number;
    readonly chromaticDispersion: number;
    readonly bloom: number;
  };
  /** T1 (`styleCartridgeColor.ts`): unset / `single_ramp` is the exact legacy path. */
  readonly materialColorMode?: MaterialColorMode;
  /** `part_ramps`: `partId -> paletteRamp` override (hex, darkest -> brightest). */
  readonly partRamps?: Readonly<Record<number, readonly string[]>>;
  /** Mineral paper tooth strength (`0` off, `~0.2..1`). */
  readonly paperGrain?: number;
}

export type MaterialColorMode = 'single_ramp' | 'part_ramps' | 'preserve_hue_shaded';

export const SAKUGRA_BRAND_TOKENS = {
  voidObsidian: '07080c',
  draftingSlate: '0f131c',
  sakugaVermilion: 'ff3b2f',
  telemetryCyan: '38f2ff',
  vellumIvory: 'f4efe6',
  compassBrass: 'f2bd3f',
  titaniumMist: '9aa6bc',
} as const;

export const STYLE_CARTRIDGES: readonly StyleCartridgeSpec[] = [
  // ---------------- Group A: Neo-Y2K, Cybersigilism & Underground Print ----------------
  {
    index: 1,
    id: 'cybersigil_chrome',
    title: 'Cybersigil Chrome',
    shortCode: 'A01 // SIGIL-CHROME',
    group: 'A_NEO_Y2K_PRINT',
    tier: 'pro_studio',
    kernel: 'chrome_reflection',
    paletteRamp: ['06070b', '1a2030', '4f5d78', '9fb2d4', 'eef6ff'],
    accentHex: 'ff3b2f',
    bgHex: '06070b',
    glslPreset: { cellPx: 1, edgeThreshold: 0.24, contrast: 1.45, chromaticDispersion: 0.35, bloom: 0.65 },
  },
  {
    index: 2,
    id: 'solarized_y2k_ui',
    title: 'Solarized Y2K Media UI',
    shortCode: 'A02 // Y2K-SOLAR',
    group: 'A_NEO_Y2K_PRINT',
    tier: 'pro_studio',
    kernel: 'y2k_lcd_scan',
    paletteRamp: ['07182b', '0f3c6e', '1d82b8', '7be858', 'f8ff9c'],
    accentHex: '7be858',
    bgHex: '07182b',
    glslPreset: { cellPx: 2, edgeThreshold: 0.22, contrast: 1.25, chromaticDispersion: 0.12, bloom: 0.4 },
  },
  {
    index: 3,
    id: 'haunted_phosphor',
    title: 'Haunted Phosphor Photobash',
    shortCode: 'A03 // P31-PHOSPHOR',
    group: 'A_NEO_Y2K_PRINT',
    tier: 'pro_studio',
    kernel: 'phosphor_grain',
    paletteRamp: ['050b07', '0e2618', '1f5936', '5cd685', 'dcffe6'],
    accentHex: '5cd685',
    bgHex: '050b07',
    glslPreset: { cellPx: 2, edgeThreshold: 0.18, contrast: 1.5, chromaticDispersion: 0.18, bloom: 0.72 },
  },
  {
    index: 4,
    id: 'vermilion_punk_zine',
    title: 'Vermilion Punk Zine',
    shortCode: 'A04 // PUNK-ZINE',
    group: 'A_NEO_Y2K_PRINT',
    tier: 'pro_studio',
    kernel: 'punk_halftone',
    paletteRamp: ['0a0a0e', '2b1414', 'b8251e', 'ff3b2f', 'f4efe6'],
    accentHex: 'ff3b2f',
    bgHex: 'f4efe6',
    glslPreset: { cellPx: 5, edgeThreshold: 0.2, contrast: 1.75, chromaticDispersion: 0.0, bloom: 0.0 },
  },
  {
    index: 5,
    id: 'angelcore_silver_foil',
    title: 'Angelcore Silver Foil',
    shortCode: 'A05 // SILVER-FOIL',
    group: 'A_NEO_Y2K_PRINT',
    tier: 'pro_studio',
    kernel: 'silver_starburst',
    paletteRamp: ['0d101a', '293147', '6e7b9c', 'c9d4ec', 'ffffff'],
    accentHex: 'e6f1ff',
    bgHex: '0d101a',
    glslPreset: { cellPx: 1, edgeThreshold: 0.28, contrast: 1.3, chromaticDispersion: 0.22, bloom: 0.85 },
  },

  // ---------------- Group B: Engraving, Woodcut & Monochrome ----------------
  {
    index: 6,
    id: 'dore_engraving',
    title: 'Gustave Dore Contour Engraving',
    shortCode: 'B06 // DORE-ETCH',
    group: 'B_ENGRAVING_MONOCHROME',
    tier: 'free_core',
    kernel: 'dore_flow_hatch',
    paletteRamp: ['0e0c0a', '2b241f', '6e6052', 'bfb09c', 'f4efe6'],
    accentHex: 'ff3b2f',
    bgHex: '12100e',
    glslPreset: { cellPx: 4, edgeThreshold: 0.2, contrast: 1.4, chromaticDispersion: 0.0, bloom: 0.0 },
  },
  {
    index: 7,
    id: 'maritime_1bit_stipple',
    title: '1-Bit Maritime Stipple',
    shortCode: 'B07 // 1BIT-STIPPLE',
    group: 'B_ENGRAVING_MONOCHROME',
    tier: 'free_core',
    kernel: 'maritime_cluster_1bit',
    paletteRamp: ['12100e', 'ebe2d0'],
    accentHex: 'ebe2d0',
    bgHex: '12100e',
    glslPreset: { cellPx: 4, edgeThreshold: 0.25, contrast: 1.85, chromaticDispersion: 0.0, bloom: 0.0 },
  },
  {
    index: 8,
    id: 'carved_linocut',
    title: 'Carved Linocut Woodblock',
    shortCode: 'B08 // LINOCUT',
    group: 'B_ENGRAVING_MONOCHROME',
    tier: 'pro_studio',
    kernel: 'linocut_chisel',
    paletteRamp: ['111014', '362722', '9c3a2b', 'e8d8c3'],
    accentHex: 'ff3b2f',
    bgHex: '111014',
    glslPreset: { cellPx: 5, edgeThreshold: 0.22, contrast: 1.6, chromaticDispersion: 0.0, bloom: 0.0 },
  },
  {
    index: 9,
    id: 'chiaroscuro_statue',
    title: 'Chiaroscuro Raking-Light Statue',
    shortCode: 'B09 // CHIAROSCURO',
    group: 'B_ENGRAVING_MONOCHROME',
    tier: 'pro_studio',
    kernel: 'chiaroscuro_bayer',
    paletteRamp: ['09090c', '1d1c21', '423f47', '7d7782', 'BEB6BF', 'f2ece4'],
    accentHex: 'f2bd3f',
    bgHex: '09090c',
    glslPreset: { cellPx: 4, edgeThreshold: 0.24, contrast: 1.5, chromaticDispersion: 0.0, bloom: 0.15 },
  },
  {
    index: 10,
    id: 'risograph_2ink',
    title: 'Risograph 2-Ink Overprint',
    shortCode: 'B10 // RISO-2INK',
    group: 'B_ENGRAVING_MONOCHROME',
    tier: 'pro_studio',
    kernel: 'risograph_2drum',
    paletteRamp: ['13294b', '1b365d', 'ff4838', 'f6f1e7'],
    accentHex: 'ff4838',
    bgHex: 'f6f1e7',
    glslPreset: { cellPx: 4, edgeThreshold: 0.2, contrast: 1.35, chromaticDispersion: 0.08, bloom: 0.0 },
  },

  // ---------------- Group C: Breakcore, Terminal & Signal Telemetry ----------------
  {
    index: 11,
    id: 'sobel_ascii',
    title: 'Edge-Directed Sobel ASCII',
    shortCode: 'C11 // SOBEL-ASCII',
    group: 'C_BREAKCORE_TELEMETRY',
    tier: 'free_core',
    kernel: 'sobel_ascii_glyph',
    paletteRamp: ['07080c', '102636', '1f6f8b', '38f2ff', 'eaffff'],
    accentHex: '38f2ff',
    bgHex: '07080c',
    glslPreset: { cellPx: 8, edgeThreshold: 0.16, contrast: 1.4, chromaticDispersion: 0.18, bloom: 0.45 },
  },
  {
    index: 12,
    id: 'quadtree_reticles',
    title: 'Quadtree Target Reticles',
    shortCode: 'C12 // QUADTREE-[+]',
    group: 'C_BREAKCORE_TELEMETRY',
    tier: 'pro_studio',
    kernel: 'quadtree_reticle',
    paletteRamp: ['07080c', '182030', '38f2ff', 'ff3b2f', 'f4efe6'],
    accentHex: 'ff3b2f',
    bgHex: '07080c',
    glslPreset: { cellPx: 16, edgeThreshold: 0.18, contrast: 1.35, chromaticDispersion: 0.1, bloom: 0.35 },
  },
  {
    index: 13,
    id: 'causal_datamosh',
    title: 'Causal Datamosh & Slice-Tear',
    shortCode: 'C13 // DATAMOSH',
    group: 'C_BREAKCORE_TELEMETRY',
    tier: 'pro_studio',
    kernel: 'causal_datamosh',
    paletteRamp: ['08090f', '241438', 'ff3b2f', '38f2ff', 'f4efe6'],
    accentHex: 'ff3b2f',
    bgHex: '08090f',
    glslPreset: { cellPx: 12, edgeThreshold: 0.2, contrast: 1.45, chromaticDispersion: 0.55, bloom: 0.4 },
  },
  {
    index: 14,
    id: 'crt_shadow_mask',
    title: 'CRT Phosphor Shadow-Mask',
    shortCode: 'C14 // CRT-PHOSPHOR',
    group: 'C_BREAKCORE_TELEMETRY',
    tier: 'pro_studio',
    kernel: 'crt_aperture_grille',
    paletteRamp: ['06070a', '1b2436', '3884ff', 'ff5238', 'f5f7ff'],
    accentHex: 'ff5238',
    bgHex: '06070a',
    glslPreset: { cellPx: 3, edgeThreshold: 0.2, contrast: 1.3, chromaticDispersion: 0.3, bloom: 0.6 },
  },
  {
    index: 15,
    id: 'technical_xray_4pass',
    title: '4-Pass Technical X-Ray',
    shortCode: 'C15 // 4PASS-XRAY',
    group: 'C_BREAKCORE_TELEMETRY',
    tier: 'pro_studio',
    kernel: 'xray_4pass',
    paletteRamp: ['060912', '12284c', '38f2ff', '8a64ff', 'ff5c8a'],
    accentHex: '38f2ff',
    bgHex: '060912',
    glslPreset: { cellPx: 4, edgeThreshold: 0.14, contrast: 1.2, chromaticDispersion: 0.0, bloom: 0.25 },
  },

  // ---------------- Group D: Stylized 3D Raymarching, Retro & Sakuga ----------------
  {
    index: 16,
    id: 'raymarched_pbr_noir',
    title: 'Raymarched PBR Noir & Volumetrics',
    shortCode: 'D16 // CAUCHY-NOIR',
    group: 'D_RAYMARCH_RETRO_SAKUGA',
    tier: 'pro_studio',
    kernel: 'cauchy_pbr_noir',
    paletteRamp: ['07080c', '151b28', '3a4968', '9fb6dc', 'f4f8ff'],
    accentHex: '38f2ff',
    bgHex: '07080c',
    glslPreset: { cellPx: 1, edgeThreshold: 0.26, contrast: 1.38, chromaticDispersion: 0.42, bloom: 0.78 },
  },
  {
    index: 17,
    id: 'affine_vertex_wobble',
    title: '32-Bit Affine Vertex Wobble',
    shortCode: 'D17 // AFFINE-32BIT',
    group: 'D_RAYMARCH_RETRO_SAKUGA',
    tier: 'pro_studio',
    kernel: 'affine_rgb555_dither',
    paletteRamp: ['0b0c14', '262b44', '5a6988', 'c28d4c', 'ebe4d8'],
    accentHex: 'f2bd3f',
    bgHex: '0b0c14',
    glslPreset: { cellPx: 3, edgeThreshold: 0.25, contrast: 1.25, chromaticDispersion: 0.05, bloom: 0.1 },
  },
  {
    index: 18,
    id: 'comic_halftone_12fps',
    title: 'Comic Halftone Stepped-12fps',
    shortCode: 'D18 // HALFTONE-12F',
    group: 'D_RAYMARCH_RETRO_SAKUGA',
    tier: 'pro_studio',
    kernel: 'comic_benday_dot',
    paletteRamp: ['0a0b10', '1d2b53', 'ff3b2f', 'ffec27', 'f4efe6'],
    accentHex: 'ff3b2f',
    bgHex: '0a0b10',
    glslPreset: { cellPx: 6, edgeThreshold: 0.2, contrast: 1.5, chromaticDispersion: 0.1, bloom: 0.15 },
  },
  {
    index: 19,
    id: 'raw_sakuga_impact',
    title: 'Raw Sakuga Impact Strobe',
    shortCode: 'D19 // SAKUGA-IMPACT',
    group: 'D_RAYMARCH_RETRO_SAKUGA',
    tier: 'pro_studio',
    kernel: 'sakuga_impact_strobe',
    paletteRamp: ['050507', 'ff3b2f', 'ffffff'],
    accentHex: 'ff3b2f',
    bgHex: '050507',
    glslPreset: { cellPx: 1, edgeThreshold: 0.18, contrast: 2.2, chromaticDispersion: 0.0, bloom: 0.5 },
  },
  {
    index: 20,
    id: 'cad_cutaway',
    title: 'Architectural CAD Cutaway',
    shortCode: 'D20 // CAD-BLUEPRINT',
    group: 'D_RAYMARCH_RETRO_SAKUGA',
    tier: 'pro_studio',
    kernel: 'cad_blueprint_iso',
    paletteRamp: ['070c18', '0f2342', '1e4d8c', '38f2ff', 'f4efe6'],
    accentHex: '38f2ff',
    bgHex: '070c18',
    glslPreset: { cellPx: 8, edgeThreshold: 0.12, contrast: 1.3, chromaticDispersion: 0.0, bloom: 0.2 },
  },

  // ---------------- Group E: Liminal, Dark-Romantic & Spatial ----------------
  {
    index: 21,
    id: 'webcore_mixed_collage',
    title: 'Webcore Mixed-Res Cutout Collage',
    shortCode: 'E21 // WEBCORE-COLLAGE',
    group: 'E_LIMINAL_DARK_SPATIAL',
    tier: 'pro_studio',
    kernel: 'webcore_cutout_collage',
    paletteRamp: ['0b1026', '2458d3', '4cb848', 'f2e85c', 'ffffff'],
    accentHex: 'ff2a3c',
    bgHex: '2458d3',
    glslPreset: { cellPx: 2, edgeThreshold: 0.22, contrast: 1.4, chromaticDispersion: 0.06, bloom: 0.05 },
  },
  {
    index: 22,
    id: 'liminal_digicam_monolith',
    title: 'Liminal Digicam & JPEG Monolith',
    shortCode: 'E22 // LIMINAL-JPEG',
    group: 'E_LIMINAL_DARK_SPATIAL',
    tier: 'pro_studio',
    kernel: 'liminal_jpeg_monolith',
    paletteRamp: ['000000', '1c2820', '4c7838', '8ab8d0', 'eaf2f8'],
    accentHex: 'ffffff',
    bgHex: '8ab8d0',
    glslPreset: { cellPx: 8, edgeThreshold: 0.2, contrast: 1.15, chromaticDispersion: 0.14, bloom: 0.3 },
  },
  {
    index: 23,
    id: 'sfumato_violet_portal',
    title: 'Dark-Romantic Sfumato & Violet Portal',
    shortCode: 'E23 // SFUMATO-PORTAL',
    group: 'E_LIMINAL_DARK_SPATIAL',
    tier: 'pro_studio',
    kernel: 'sfumato_mist_portal',
    paletteRamp: ['090712', '1b1433', '3d2c7a', '7a68e8', 'e6e0ff'],
    accentHex: '9d7bff',
    bgHex: '0d091c',
    glslPreset: { cellPx: 1, edgeThreshold: 0.3, contrast: 1.1, chromaticDispersion: 0.2, bloom: 0.9 },
  },
  {
    index: 24,
    id: 'chalk_stipple_biolum',
    title: 'Dry-Chalk Bioluminescent Stipple',
    shortCode: 'E24 // CHALK-BIOLUM',
    group: 'E_LIMINAL_DARK_SPATIAL',
    tier: 'pro_studio',
    kernel: 'chalk_tooth_biolum',
    paletteRamp: ['16182e', '3c44b8', '5268f2', '9ff5e8', 'ffffff'],
    accentHex: '9ff5e8',
    bgHex: '16182e',
    glslPreset: { cellPx: 1, edgeThreshold: 0.2, contrast: 1.55, chromaticDispersion: 0.0, bloom: 0.55 },
  },
  {
    index: 25,
    id: 'pointcloud_depth_relight',
    title: 'Point-Cloud & 2.5D Torch Relight',
    shortCode: 'E25 // HOLOGRAM-PARALLAX',
    group: 'E_LIMINAL_DARK_SPATIAL',
    tier: 'pro_studio',
    kernel: 'hologram_pointcloud',
    paletteRamp: ['05070e', '14223d', '2e6bd9', '6ef2ff', 'fff6dc'],
    accentHex: 'ffb84d',
    bgHex: '05070e',
    glslPreset: { cellPx: 4, edgeThreshold: 0.18, contrast: 1.3, chromaticDispersion: 0.32, bloom: 0.7 },
  },
  ...GROUP_F_CARTRIDGES,
] as const;

/** Pre-rename ids (saved scenes, MCP calls, receipts) -> trademark-clean canonical ids. */
export const LEGACY_STYLE_CARTRIDGE_ID_ALIASES = {
  maritime_1bit_legacy: 'maritime_1bit_stipple',
  ps1_affine_wobble: 'affine_vertex_wobble',
} as const;

/** Pre-rename kernel names -> canonical kernels; `evalStyleCartridgePixel` accepts both. */
export const LEGACY_STYLE_KERNEL_ALIASES = {
  maritime_cluster_legacy: 'maritime_cluster_1bit',
  ps1_rgb555_dither: 'affine_rgb555_dither',
} as const;

/** 33 canonical ids plus read-only legacy alias keys pointing at the same spec objects. */
export const STYLE_CARTRIDGE_BY_ID: Readonly<Record<string, StyleCartridgeSpec>> = (() => {
  const byId: Record<string, StyleCartridgeSpec> = Object.fromEntries(STYLE_CARTRIDGES.map((c) => [c.id, c]));
  for (const [legacy, canonical] of Object.entries(LEGACY_STYLE_CARTRIDGE_ID_ALIASES)) byId[legacy] = byId[canonical];
  return Object.freeze(byId);
})();

/** Canonical or legacy id -> spec; `undefined` for unknown ids (never prototype keys). */
export function resolveStyleCartridge(idOrAlias: string): StyleCartridgeSpec | undefined {
  return Object.hasOwn(STYLE_CARTRIDGE_BY_ID, idOrAlias) ? STYLE_CARTRIDGE_BY_ID[idOrAlias] : undefined;
}

const BANNED_REGISTRY_TOKENS = ['OBRA', 'TRINITRON', 'PS1', 'PSX', 'PLAYSTATION', 'SONY', 'SPIDER'] as const;

/**
 * Third-party trademark tokens in canonical ids, kernels, titles and short codes, as
 * `"<id>.<field>: <TOKEN>"`. Word match after folding `_ - . /`; tokens of 5+ chars also match inside words.
 */
export function auditStyleCartridgeRegistryTokens(specs: readonly StyleCartridgeSpec[] = STYLE_CARTRIDGES): string[] {
  const out: string[] = [];
  for (const c of specs) {
    for (const field of ['id', 'kernel', 'title', 'shortCode'] as const) {
      const text = c[field].toUpperCase();
      const words = ` ${text.replace(/[^A-Z0-9]+/g, ' ')} `;
      const joined = text.replace(/[^A-Z0-9]+/g, '');
      for (const t of BANNED_REGISTRY_TOKENS) {
        if (words.includes(` ${t} `) || (t.length >= 5 && joined.includes(t))) out.push(`${c.id}.${field}: ${t}`);
      }
    }
  }
  return out;
}

export const STARTER_STYLE_IDS: readonly string[] = Object.freeze(
  STYLE_CARTRIDGES.filter((c) => c.tier === 'free_core').map((c) => c.id),
);

export const PRO_STYLE_IDS: readonly string[] = Object.freeze(
  STYLE_CARTRIDGES.filter((c) => c.tier === 'pro_studio').map((c) => c.id),
);

// ----------------------------------------- Deterministic Surface Evaluation Kernel

export interface CartridgeSurfaceSample {
  /** Pixel coordinates on output plate. */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  /** Signed distance (`< 0` inside subject silhouette, `> 0` background). */
  readonly sdf: number;
  /** Unit surface normal (`nx, ny, nz`). */
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  /** Optional camera-space key direction for dynamic chiaroscuro. */
  readonly lightX?: number;
  readonly lightY?: number;
  readonly lightZ?: number;
  /** Base lit tone in `[0..1]`. */
  readonly luma: number;
  /** Edge gradient `(gx, gy)` and magnitude in `[0..1]`. */
  readonly edgeGx: number;
  readonly edgeGy: number;
  readonly edgeMag: number;
  /** Semantic part index (`0` = background). */
  readonly partId: number;
  /** Optional construction lines (`[0..1]`) and focal impact spark (`[0..1]`). */
  readonly constructionMask: number;
  readonly sparkMask: number;
  readonly rimMask: number;
  /**
   * Output px per design px (e.g. `>1` for 1080p / 3200px plates). Scales every absolute-pixel
   * grid, cell, hatch, dither and scanline period; `undefined` or `1` is the exact default path.
   */
  readonly pxScale?: number;
  /** T1 material base colour (`0..255` bytes) for `preserve_hue_shaded`. */
  readonly albedoR?: number;
  readonly albedoG?: number;
  readonly albedoB?: number;
  /** Cast-shadow visibility: `0` = crisp umbra, `1` / `undefined` = sunlit. */
  readonly shadow?: number;
  /** v14 G-buffer linear view depth (`0..1`, `0` = near, `1` = far). */
  readonly depth?: number;
  /** v14 `gObjPos` quantized rest/bind-pose surface coordinates (`0..65535`) & 1-sided screen derivatives. */
  readonly objX?: number;
  readonly objY?: number;
  readonly objZ?: number;
  readonly objDxX?: number;
  readonly objDxY?: number;
  readonly objDxZ?: number;
  readonly objDyX?: number;
  readonly objDyY?: number;
  readonly objDyZ?: number;
  /** v14 `SurfaceReliefPlate` physical micro-relief channels (`N_macro` stays pure on `nx,ny,nz`). */
  readonly cavityAO?: number;
  readonly microNx?: number;
  readonly microNy?: number;
  readonly inkCatch?: number;
}

/** Semantic `partId` of the focal accent part (sigil / impact star) every kernel paints in its accent. */
export const PART_ACCENT = 4 as const;

type Rgb = [number, number, number];
type RgbIn = readonly number[];
const VERMILION: Rgb = [255, 59, 47];
const CYAN: Rgb = [56, 242, 255];
const VELLUM: Rgb = [244, 239, 230];

interface ParsedCartridgeHex {
  readonly bg: Rgb;
  readonly accent: Rgb;
  readonly ramp: Rgb[];
  /** Canonical kernel (legacy aliases resolved once per spec). */
  readonly kernel: DitherKernelKind;
}

// shortcut: keyed by spec identity, so a spec object mutated after its first pixel keeps stale colours; specs are treated as immutable.
const HEX_CACHE = new WeakMap<StyleCartridgeSpec, ParsedCartridgeHex>();
// One-entry memo in front of the WeakMap: a scanline shades thousands of pixels with the same spec.
let hexLastSpec: StyleCartridgeSpec | undefined;
let hexLast: ParsedCartridgeHex | undefined;

function parsedHex(c: StyleCartridgeSpec): ParsedCartridgeHex {
  if (c === hexLastSpec) return hexLast!;
  let p = HEX_CACHE.get(c);
  if (!p) {
    const kernel = (LEGACY_STYLE_KERNEL_ALIASES as Readonly<Record<string, DitherKernelKind>>)[c.kernel] ?? c.kernel;
    p = { bg: hexToRgbTuple(c.bgHex), accent: hexToRgbTuple(c.accentHex), ramp: c.paletteRamp.map(hexToRgbTuple), kernel };
    HEX_CACHE.set(c, p);
  }
  hexLastSpec = c;
  hexLast = p;
  return p;
}

const BAYER4 = [0, 8, 2, 10, 12, 4, 14, 6, 3, 11, 1, 9, 15, 7, 13, 5] as const;
const CLUSTER4 = [12, 5, 6, 13, 4, 0, 1, 7, 11, 3, 2, 8, 15, 10, 9, 14] as const;

export function hexToRgbTuple(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '');
  return [
    Number.parseInt(clean.slice(0, 2), 16) || 0,
    Number.parseInt(clean.slice(2, 4), 16) || 0,
    Number.parseInt(clean.slice(4, 6), 16) || 0,
  ];
}

// Scratch colour register for intermediate mixes (kernels are synchronous; never escapes a call).
const C0: Rgb = [0, 0, 0];

/** Write the kernel result register (`CARTRIDGE_PX`). */
function px(r: number, g: number, b: number): void {
  const p = CARTRIDGE_PX;
  p[0] = r;
  p[1] = g;
  p[2] = b;
  p[3] = 255;
}

function pxRgb(c: RgbIn): void {
  px(c[0], c[1], c[2]);
}

/** `d = round(a + (b - a) * clamp01(t))` per channel; `d` may alias `a` or `b` (channels are independent). */
function mixTo(d: Rgb, a: RgbIn, b: RgbIn, t: number): Rgb {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  d[0] = Math.round(a[0] + (b[0] - a[0]) * u);
  d[1] = Math.round(a[1] + (b[1] - a[1]) * u);
  d[2] = Math.round(a[2] + (b[2] - a[2]) * u);
  return d;
}

/** `mixTo` with scalar endpoints (no per-pixel colour literals). */
function mix6To(d: Rgb, ar: number, ag: number, ab: number, br: number, bg: number, bb: number, t: number): Rgb {
  const u = t < 0 ? 0 : t > 1 ? 1 : t;
  d[0] = Math.round(ar + (br - ar) * u);
  d[1] = Math.round(ag + (bg - ag) * u);
  d[2] = Math.round(ab + (bb - ab) * u);
  return d;
}

function rampTo(d: Rgb, ramp: readonly Rgb[], t: number): Rgb {
  if (ramp.length === 0) {
    d[0] = 0;
    d[1] = 0;
    d[2] = 0;
    return d;
  }
  if (ramp.length === 1) {
    d[0] = ramp[0][0];
    d[1] = ramp[0][1];
    d[2] = ramp[0][2];
    return d;
  }
  const u = (t < 0 ? 0 : t > 1 ? 1 : t) * (ramp.length - 1);
  const i0 = Math.min(ramp.length - 2, Math.floor(u));
  const f = u - i0;
  return mixTo(d, ramp[i0], ramp[i0 + 1], f);
}

function asciiGlyphBit(lx: number, ly: number, slot: number): number {
  // 8x8 procedural edge-directed glyph mask (`[+]`=4, `|`=3, `-`=2, `/`=1, `\`=0, `.`=-1)
  if (slot === 4) {
    const border = lx === 0 || lx === 7 || ly === 0 || ly === 7 ? 1 : 0;
    const cross = (lx === 3 || lx === 4) && ly >= 2 && ly <= 5 ? 1 : (ly === 3 || ly === 4) && lx >= 2 && lx <= 5 ? 1 : 0;
    return border || cross ? 1 : 0;
  }
  if (slot === 3) return lx === 3 || lx === 4 ? 1 : 0;
  if (slot === 2) return ly === 3 || ly === 4 ? 1 : 0;
  if (slot === 1) return Math.abs(lx + ly - 7) <= 1 ? 1 : 0;
  if (slot === 0) return Math.abs(lx - ly) <= 1 ? 1 : 0;
  return (lx === 3 || lx === 4) && (ly === 3 || ly === 4) ? 1 : 0;
}

// `round(sin(x * 0.03) * 1.5)` depends on the column only: memoised per integer x (same detMath value, in -2..2).
let skyRow = new Int8Array(0);

function skyRowOffset(x: number): number {
  if (!(x >= 0 && x < 65536 && Math.floor(x) === x)) return Math.round(sin(x * 0.03) * 1.5);
  if (x >= skyRow.length) {
    const next = new Int8Array(Math.max(x + 1, skyRow.length * 2, 256));
    for (let i = 0; i < next.length; i++) next[i] = Math.round(sin(i * 0.03) * 1.5);
    skyRow = next;
  }
  return skyRow[x];
}

type MutableSample ={ -readonly [K in keyof CartridgeSurfaceSample]: CartridgeSurfaceSample[K] };
// Scratch sample for the `pxScale` design-px lattice (one per call, never nested).
const SCALED: MutableSample = {
  x: 0, y: 0, width: 0, height: 0, sdf: 0, nx: 0, ny: 0, nz: 1, luma: 0, edgeGx: 0, edgeGy: 0, edgeMag: 0, partId: 0,
  lightX: undefined, lightY: undefined, lightZ: undefined,
  constructionMask: 0, sparkMask: 0, rimMask: 0, pxScale: 1, albedoR: undefined, albedoG: undefined, albedoB: undefined, shadow: undefined,
};

/** Route pxScale + T1, then run the kernel; the raw result lands in `CARTRIDGE_PX`. */
function evalCartridgeCore(cartridge: StyleCartridgeSpec, s: CartridgeSurfaceSample): void {
  const k = s.pxScale;
  if (k !== undefined && k !== 1) {
    if (!(k > 0 && Number.isFinite(k))) throw new RangeError(`pxScale must be a finite number > 0, got ${k}`);
    // Evaluate on the design-px lattice: every integer period (grid, cell, hatch, Bayer, scanline) stretches by k.
    const t = SCALED;
    t.x = Math.floor(s.x / k);
    t.y = Math.floor(s.y / k);
    t.width = s.width / k;
    t.height = s.height / k;
    t.sdf = s.sdf;
    t.nx = s.nx;
    t.ny = s.ny;
    t.nz = s.nz;
    t.lightX = s.lightX;
    t.lightY = s.lightY;
    t.lightZ = s.lightZ;
    t.luma = s.luma;
    t.edgeGx = s.edgeGx;
    t.edgeGy = s.edgeGy;
    t.edgeMag = s.edgeMag;
    t.partId = s.partId;
    t.constructionMask = s.constructionMask;
    t.sparkMask = s.sparkMask;
    t.rimMask = s.rimMask;
    t.albedoR = s.albedoR;
    t.albedoG = s.albedoG;
    t.albedoB = s.albedoB;
    t.shadow = s.shadow;
    s = t;
  }
  if (needsMaterialColor(cartridge, s)) evalMaterialColorInto(cartridge, s, evalKernelInto);
  else evalKernelInto(cartridge, s);
}

/**
 * Evaluate a single pixel `(x, y)` through any of the 33 declarative `StyleCartridgeSpec` kernels.
 * Deterministic across Node, Browser Workers, and Linux/Windows architectures.
 */
export function evalStyleCartridgePixel(
  cartridge: StyleCartridgeSpec,
  s: CartridgeSurfaceSample,
): [number, number, number, number] {
  evalCartridgeCore(cartridge, s);
  const p = CARTRIDGE_PX;
  return [p[0], p[1], p[2], p[3]];
}

/**
 * Zero-allocation twin of `evalStyleCartridgePixel`: writes the exact same `[r, g, b, a]` into
 * `out[offset..offset + 3]` (the same bytes a typed-array store of the returned tuple would give).
 */
export function evalStyleCartridgePixelInto(
  spec: StyleCartridgeSpec,
  sample: CartridgeSurfaceSample,
  out: Uint8Array | Uint8ClampedArray,
  offset: number,
): void {
  evalCartridgeCore(spec, sample);
  const p = CARTRIDGE_PX;
  out[offset] = p[0];
  out[offset + 1] = p[1];
  out[offset + 2] = p[2];
  out[offset + 3] = p[3];
}

/** Kernel core on an already routed sample (never reads `pxScale` / `shadow`); writes `CARTRIDGE_PX`. */
function evalKernelInto(cartridge: StyleCartridgeSpec, s: CartridgeSurfaceSample): void {
  const inside = s.sdf <= 0;
  const { bg, accent, ramp, kernel } = parsedHex(cartridge);
  const vermilion = VERMILION;
  const cyan = CYAN;
  const vellum = VELLUM;
  const bayer = BAYER4[((s.y & 3) << 2) | (s.x & 3)] / 15;
  const cluster = CLUSTER4[((s.y & 3) << 2) | (s.x & 3)] / 15;

  switch (kernel) {
    case 'acidwave_mercury_grid':
    case 'kdesign_bento_block':
    case 'dreamscape_arch_umbra':
    case 'hyperbloom_prism_rib':
    case 'neoswiss_swell_rule':
    case 'surreal_outline_flat':
    case 'spark_ridge_shimmer':
    case 'art_deco_sunburst_gilt': {
      return groupFInto(kernel, cartridge, s, bg, accent, ramp);
    }

    case 'cad_blueprint_iso': {
      // Architectural CAD Blueprint: deep indigo grid + construction lines + iso-distance rings + crisp cyan wireframe
      if (inside) {
        if (s.partId === PART_ACCENT) return pxRgb(vermilion);
        const iso = Math.abs(((s.sdf * 260) % 1 + 1) % 1 - 0.5) < 0.11 ? 1 : 0;
        return pxRgb(mix6To(C0, 14, 38, 74, cyan[0], cyan[1], cyan[2], 0.22 + s.rimMask * 0.68 + iso * 0.35));
      }
      const gridMajor = s.x % 48 === 0 || s.y % 48 === 0 ? 0.22 : s.x % 12 === 0 || s.y % 12 === 0 ? 0.08 : 0;
      const col = mix6To(C0, 7, 11, 22, 28, 72, 132, gridMajor + s.constructionMask * 0.65);
      const outerIso = s.sdf < 0.18 && Math.abs(((s.sdf * 180) % 1) - 0.5) < 0.08 ? 0.32 : 0;
      return pxRgb(mixTo(C0, col, cyan, outerIso));
    }

    case 'dore_flow_hatch': {
      // Gustave Dore Normal-Tangent Copperplate Engraving
      if (!inside) {
        // Subtle horizontal sky engraving lines on dark obsidian-sepia ground
        const skyWave = (s.y + skyRowOffset(s.x)) % 5 === 0 ? 0.14 : 0;
        return pxRgb(mix6To(C0, 14, 12, 11, 44, 38, 33, skyWave + s.constructionMask * 0.18));
      }
      if (s.partId === PART_ACCENT) return pxRgb(vermilion);
      if (s.rimMask > 0.62) return pxRgb(vellum);
      if (s.luma > 0.82) return pxRgb(vellum);
      if (s.luma < 0.20) return px(15, 13, 11);
      const period = 4.5;
      const hl = hypot(s.nx, s.ny);
      const gx = hl > 0.08 ? s.nx / hl : 0.7071;
      const gy = hl > 0.08 ? -s.ny / hl : 0.7071;
      const wave = sin(((s.x * gx + s.y * gy) * TAU) / period);
      const threshold = 1 - 1.85 * (1 - s.luma);
      return wave >= threshold ? px(15, 13, 11) : pxRgb(vellum);
    }

    case 'maritime_cluster_1bit': {
      if (!inside) {
        const dot = s.constructionMask > 0.45 && (s.x + s.y) % 2 === 0;
        return dot ? px(235, 226, 208) : px(16, 14, 12);
      }
      const lit = s.rimMask > 0.55 || s.partId === PART_ACCENT || s.luma > cluster * 0.78 + 0.12;
      return lit ? px(235, 226, 208) : px(16, 14, 12);
    }

    case 'sobel_ascii_glyph': {
      // Edge-Directed Sobel ASCII (`| - / \` + `[+]`) over deep void obsidian
      const cell = 8;
      const lx = ((s.x % cell) + cell) % cell;
      const ly = ((s.y % cell) + cell) % cell;
      if (!inside && s.edgeMag < 0.12) {
        const bgGrid = s.constructionMask > 0.5 && lx === 3 && ly === 3 ? 0.35 : 0;
        return pxRgb(mix6To(C0, 7, 8, 12, cyan[0], cyan[1], cyan[2], bgGrid));
      }
      let slot = -1;
      if (s.rimMask > 0.42 || s.edgeMag > 0.28 || s.partId === PART_ACCENT) {
        if (s.partId === PART_ACCENT || s.edgeMag > 0.62) slot = 4;
        else if (Math.abs(s.edgeGx) > Math.abs(s.edgeGy) * 1.4) slot = 3;
        else if (Math.abs(s.edgeGy) > Math.abs(s.edgeGx) * 1.4) slot = 2;
        else slot = s.edgeGx * s.edgeGy >= 0 ? 1 : 0;
      } else if (s.luma > 0.55) {
        slot = 2;
      }
      if (!asciiGlyphBit(lx, ly, slot)) return pxRgb(mix6To(C0, 10, 14, 22, 22, 46, 66, s.luma));
      return s.partId === PART_ACCENT ? pxRgb(vermilion) : pxRgb(mix6To(C0, 34, 150, 188, 220, 252, 255, s.luma));
    }

    case 'cauchy_pbr_noir': {
      // Moody Wet-Slate PBR Noir: #07080C..#151B28 wet basalt shadow floor, brushed GGX slate bands & Cauchy dispersive rim
      if (!inside) {
        const halo = s.sparkMask * 0.24 + s.constructionMask * 0.14;
        return pxRgb(mix6To(C0, bg[0], bg[1], bg[2], 24, 42, 68, halo));
      }
      if (s.partId === PART_ACCENT) {
        const glow = clamp01(s.luma * 0.78 + s.rimMask * 0.32);
        return glow < 0.5
          ? pxRgb(mix6To(C0, 124, 26, 18, 214, 72, 31, glow * 2))
          : pxRgb(mix6To(C0, 214, 72, 31, 255, 224, 156, (glow - 0.5) * 2));
      }
      const shFloor = smoothstep(0.0, 0.52, s.luma);
      const brush = 0.5 + 0.5 * sin(s.nx * 9.5 - s.ny * 4.8 + s.nz * 4.2);
      const midBand = smoothstep(0.46, 0.9, s.luma) * (0.45 + 0.55 * brush);
      const s1 = clamp01(midBand * 1.45);
      const s2 = smoothstep(0.45, 0.96, midBand);
      const ggx = detPow(clamp01(s.luma * 0.76 + Math.max(0, s.nz) * 0.24), 5.0) * smoothstep(0.58, 0.94, s.luma) * (0.5 + 0.5 * brush);
      const fresnel = detPow(1 - Math.max(0, s.nz), 3.2);
      const rim = clamp01(Math.max(fresnel * (0.28 + 0.72 * s.luma), s.rimMask * (0.26 + 0.74 * s.luma) + s.edgeMag * 0.18 * s.luma));
      const disp = s.nx * 0.78 - s.ny * 0.42;
      const wSplit = clamp01(-disp) * rim * 0.52;
      const cSplit = (0.35 + 0.65 * clamp01(disp)) * rim * 0.78;
      const crest = smoothstep(0.68, 0.96, rim * (0.45 + 0.55 * s.luma)) * 0.65;
      let r = 7 + 14 * shFloor;
      let g = 8 + 19 * shFloor;
      let b = 12 + 28 * shFloor;
      r += (58 - r) * s1; g += (73 - g) * s1; b += (104 - b) * s1;
      r += (159 - r) * s2; g += (182 - g) * s2; b += (220 - b) * s2;
      r += (244 - r) * ggx; g += (248 - g) * ggx; b += (255 - b) * ggx;
      r += (246 - r) * wSplit; g += (168 - g) * (wSplit * 0.75); b += (88 - b) * (wSplit * 0.32);
      r += (accent[0] - r) * (cSplit * 0.42); g += (accent[1] - g) * (cSplit * 0.86); b += (accent[2] - b) * cSplit;
      r += (244 - r) * crest; g += (248 - g) * crest; b += (255 - b) * crest;
      return px(Math.round(r), Math.round(g), Math.round(b));
    }

    case 'chrome_reflection': {
      // Obsidian-knight chisel chrome: razor-quantised specular bands + crimson (196, 16, 40) 4-point sigil accent
      if (!inside) {
        const halo = mix6To(C0, 6, 7, 11, 30, 44, 70, s.sparkMask * 0.3);
        return pxRgb(mix6To(C0, halo[0], halo[1], halo[2], 196, 16, 40, s.constructionMask * 0.32));
      }
      if (s.partId === PART_ACCENT || s.constructionMask > 0.35) {
        // 4-point sigil: hard cross arms where the normal crosses either screen axis
        const arm = Math.abs(s.nx) < 0.1 || Math.abs(s.ny) < 0.1;
        return pxRgb(arm ? mix6To(C0, 196, 16, 40, 255, 218, 224, 0.35 + s.luma * 0.55) : mix6To(C0, 58, 4, 14, 196, 16, 40, 0.35 + s.luma * 0.65));
      }
      if (s.rimMask > 0.72) return px(196, 16, 40);
      const facet = sin(s.nx * 9.5 - s.ny * 6.5 + s.nz * 3.2);
      const fresnel = detPow(1 - Math.max(0, s.nz), 2.2);
      // Chisel steps: no gradients between bands, only obsidian / steel / razor highlight
      const band = facet > 0.78 - s.luma * 0.3 ? 1 : facet > 0.05 ? 0.45 : 0.06;
      return pxRgb(rampTo(C0, ramp, clamp01(band * 0.9 + fresnel * 0.22)));
    }

    case 'phosphor_grain': {
      // P31 CCTV phosphor: hash shot-noise + rolling horizontal sync bar + interlace
      const shot = detHash01(s.x, s.y, 313) - 0.5;
      const barY = Math.floor(s.height * 0.62);
      const roll = s.y >= barY && s.y < barY + Math.max(2, s.height >> 4) ? 0.3 : 0;
      const scan = (s.y & 1) === 0 ? 1 : 0.84;
      const tone = inside
        ? s.partId === PART_ACCENT
          ? 1
          : s.luma * 0.86 + s.rimMask * 0.16 + shot * 0.24 + roll
        : 0.05 + s.constructionMask * 0.1 + shot * 0.1 + roll * 0.6;
      return pxRgb(rampTo(C0, ramp, clamp01(tone * scan)));
    }

    case 'silver_starburst': {
      // Angelcore silver foil: grazing metallic sheen + anisotropic 4-point cross flare on hot texels
      const lx = s.x & 7;
      const ly = s.y & 7;
      const flareArm = ly === 3 || (lx === 3 && Math.abs(ly - 3) <= 2);
      const hot = s.luma > 0.84 || s.sparkMask > 0.35;
      if (hot && flareArm) return lx === 3 && ly === 3 ? px(255, 255, 255) : pxRgb(accent);
      if (!inside) return pxRgb(mixTo(C0, bg, accent, s.sparkMask * 0.4 + s.constructionMask * 0.08));
      if (s.partId === PART_ACCENT) return pxRgb(accent);
      const sheen = 1 - Math.max(0, s.nz);
      return pxRgb(rampTo(C0, ramp, clamp01(s.luma * 0.55 + sheen * 0.55 + s.rimMask * 0.18)));
    }

    case 'chiaroscuro_bayer': {
      // Caravaggio raking side-top key; compressed N.L sinks most of the form into tenebrist shadow
      const shadow = ramp[0];
      if (!inside) return pxRgb(mix6To(C0, shadow[0], shadow[1], shadow[2], 29, 28, 33, s.constructionMask * 0.2));
      const { lightX, lightY, lightZ } = s;
      let ndl: number;
      if (lightX === undefined || lightY === undefined || lightZ === undefined) {
        if (s.partId === PART_ACCENT) return pxRgb(accent);
        ndl = (s.nx * -0.86 + s.ny * 0.42 + s.nz * 0.28) / Math.sqrt(0.9944);
      } else {
        const len = Math.sqrt(lightX * lightX + lightY * lightY + lightZ * lightZ);
        ndl = len > 1e-6 ? (s.nx * lightX + s.ny * lightY + s.nz * lightZ) / len : 0;
        if (s.partId === PART_ACCENT) {
          const g = clamp01((ndl - 0.08) * 1.45);
          return pxRgb(mix6To(C0, shadow[0], shadow[1], shadow[2], accent[0], accent[1], accent[2], g));
        }
      }
      const t = clamp01((ndl - 0.2) * 1.6);
      if (t <= 0.08) return pxRgb(shadow);
      if (t < 0.38) {
        // BAYER4 only along the terminator
        return (t - 0.08) / 0.3 > bayer ? pxRgb(rampTo(C0, ramp, 0.4)) : pxRgb(shadow);
      }
      return s.rimMask > 0.8 && ndl > 0.5 ? pxRgb(accent) : pxRgb(rampTo(C0, ramp, 0.4 + (t - 0.38) * 0.97));
    }

    case 'webcore_cutout_collage': {
      // Webcore cutout collage: per-part mismatched bit depth over an un-dithered 5-level posterize
      if (!inside) {
        const tile = ((s.x >> 4) + (s.y >> 4)) & 1;
        return pxRgb(mix6To(C0, bg[0], bg[1], bg[2], 255, 255, 255, tile * 0.07 + s.constructionMask * 0.12));
      }
      if (s.rimMask > 0.7) return px(255, 255, 255);
      if (s.partId === PART_ACCENT) return pxRgb(accent);
      const src = rampTo(C0, ramp, clamp01(s.luma * 0.9 + (s.partId % 3) * 0.12));
      const shift = s.partId % 4;
      return px(
        (Math.round((Math.min(4, Math.floor((src[0] / 255) * 5)) / 4) * 255) >> shift) << shift,
        (Math.round((Math.min(4, Math.floor((src[1] / 255) * 5)) / 4) * 255) >> shift) << shift,
        (Math.round((Math.min(4, Math.floor((src[2] / 255) * 5)) / 4) * 255) >> shift) << shift,
      );
    }

    case 'liminal_jpeg_monolith': {
      // Liminal digicam: unsharp-mask white overshoot, 8x8 mosquito ringing, 2x2 chroma noise
      if (s.edgeMag > 0.35 || (inside && s.rimMask > 0.88)) return px(255, 255, 255);
      const bx = s.x & 7;
      const by = s.y & 7;
      const chroma = (detHash01(s.x >> 1, s.y >> 1, 2202) - 0.5) * 22;
      const mosquito = s.edgeMag > 0.08 && bx > 0 && by > 0 ? (((bx + by) & 1) === 0 ? 0.07 : -0.07) : 0;
      const c: RgbIn = !inside
        ? rampTo(C0, ramp, clamp01(0.78 - (s.y / s.height) * 0.22 + mosquito))
        : s.partId === PART_ACCENT
          ? accent
          : rampTo(C0, ramp, clamp01(Math.floor((s.luma * 0.8 + 0.06) * 8) / 8 + mosquito));
      return px(Math.max(0, Math.min(255, Math.round(c[0] + chroma))), c[1], Math.max(0, Math.min(255, Math.round(c[2] - chroma))));
    }

    case 'sfumato_mist_portal': {
      // Dark-romantic sfumato: lost edges (no dark outline), violet backlight, FBM mist, pinched portal grid
      const violet = accent;
      if (inside && s.partId === PART_ACCENT) return pxRgb(violet);
      const mist = detFbm(s.x, s.y, 2300);
      if (!inside) {
        const dx = s.x - s.width * 0.5;
        const dy = s.y - s.height * 0.5;
        const pinch = 0.35 + hypot(dx, dy) / Math.max(s.width, s.height);
        const gx = Math.abs(dx * pinch) % 10;
        const gy = Math.abs(dy * pinch) % 10;
        const grid = gx < 0.9 || gy < 0.9 ? 0.16 : 0;
        const glow = exp(-Math.max(0, s.sdf) * 18);
        const c = mixTo(C0, bg, ramp[2], mist * 0.35 + grid);
        return pxRgb(mixTo(C0, c, violet, glow * 0.65));
      }
      const base = rampTo(C0, ramp, clamp01(s.luma * 0.62 + (mist - 0.5) * 0.18));
      const c = mixTo(C0, base, violet, s.rimMask * 0.55);
      // Vertical star smudge on emissive sparks
      if (s.sparkMask > 0.2 && detHash01(s.x, 0, 23) > 0.7) mixTo(C0, c, ramp[4], s.sparkMask);
      return pxRgb(C0);
    }

    case 'chalk_tooth_biolum': {
      // Dry chalk on navy paper: multi-scale tooth threshold, saturated biolum ramp (zero dead grey)
      const tooth = detHash01(s.x, s.y, 24) * 0.5 + detHash01(s.x >> 1, s.y >> 1, 241) * 0.3 + detHash01(s.x >> 2, s.y >> 2, 242) * 0.2;
      if (!inside) return pxRgb(tooth > 0.86 - s.constructionMask * 0.2 ? ramp[1] : ramp[0]);
      if (s.partId === PART_ACCENT) return pxRgb(tooth > 0.5 ? ramp[4] : accent);
      const v = smoothstep(tooth - 0.08, tooth + 0.08, s.luma + s.sparkMask * 0.4);
      return pxRgb(v > 0.5 ? mixTo(C0, ramp[3], ramp[4], (v - 0.5) * 2 * s.luma) : mixTo(C0, ramp[0], ramp[2], v * 2 + s.rimMask * 0.3));
    }

    case 'hologram_pointcloud': {
      // Depth/normal-stratified 3D LiDAR elevation scan rings, jittered 3x3 point splats & 3-stage torch relight
      const cx = Math.floor(s.x / 3);
      const cy = Math.floor(s.y / 3);
      const lx = s.x - cx * 3;
      const ly = s.y - cy * 3;
      const hCell = detHash01(cx, cy, 25);
      const jx = Math.min(2, Math.floor(hCell * 3));
      const jy = Math.min(2, Math.floor(detHash01(cx, cy, 251) * 3));
      const manh = Math.abs(lx - jx) + Math.abs(ly - jy);
      const isCore = manh === 0;
      const last = ramp.length - 1;
      const r1 = ramp[Math.min(1, last)];
      const r2 = ramp[Math.min(2, last)];
      const r3 = ramp[Math.min(3, last)];
      const r4 = ramp[last];
      if (!inside) {
        if (!isCore) return pxRgb(bg);
        const aura = exp(-Math.max(0, s.sdf) * 28);
        if (aura > 0.14 && hCell < aura * 0.82) {
          const dust = mixTo(C0, r2, r3, clamp01(aura * 1.15));
          return pxRgb(mixTo(C0, bg, dust, clamp01(0.38 + aura * 0.62)));
        }
        const dx = s.x - s.width * 0.5;
        const dy = (s.y - s.height * 0.58) * 1.35;
        const rNorm = hypot(dx, dy) / Math.max(1, Math.min(s.width, s.height));
        const ringBand = sin(rNorm * 52);
        if ((ringBand > 0.78 && hCell > 0.84) || (s.constructionMask > 0.45 && hCell > 0.88)) {
          return pxRgb(mixTo(C0, r1, r2, clamp01(ringBand)));
        }
        return pxRgb(bg);
      }
      const torch = Math.max(0, (s.nx * 0.55 - s.ny * 0.35 + s.nz * 0.76) / Math.sqrt(1.0026));
      const energy = clamp01(Math.max(torch * 0.84 + s.luma * 0.22, torch * 0.46 + s.luma * 0.54) + s.sparkMask * 0.35);
      if (s.partId === PART_ACCENT) {
        if (isCore || s.rimMask > 0.55) return pxRgb(r4);
        if (manh === 1 && hCell < 0.72) return pxRgb(accent);
        return pxRgb(mixTo(C0, bg, accent, 0.42 + 0.38 * energy));
      }
      if (s.rimMask > 0.68) {
        const rimDot = isCore || manh === 1 || s.rimMask > 0.86 || ((s.x ^ s.y) & 1) === 0;
        if (!rimDot) return pxRgb(r2);
        return pxRgb(mixTo(C0, r3, r4, clamp01((energy - 0.52) * 1.8)));
      }
      const ringWave = sin(s.y * 0.58 + s.nz * 7.2 + s.nx * 2.8);
      if (energy >= 0.30) {
        const tActive = (energy - 0.30) / 0.70;
        const tHot = clamp01((energy - 0.62) / 0.28);
        const hit =
          (ringWave > 0.14 - 0.12 * tHot && (isCore || (manh === 1 && ringWave > 0.56 - 0.38 * tHot && hCell < 0.34 + 0.54 * tActive))) ||
          (isCore && (hCell < 0.22 + 0.68 * tActive || s.edgeMag > 0.32));
        if (hit) {
          const coolPt = isCore && ringWave > 0.42
            ? r3
            : mixTo(C0, r2, r3, clamp01(0.28 + 0.72 * clamp01((energy - 0.30) / 0.36) * (isCore ? 1 : 0.55)));
          if (tHot <= 0) return pxRgb(coolPt);
          const cr = coolPt[0], cg = coolPt[1], cb = coolPt[2];
          const warmPt = mixTo(C0, accent, r4, isCore ? 0.45 + 0.55 * tHot : 0.28 * tHot);
          return pxRgb(mix6To(C0, cr, cg, cb, warmPt[0], warmPt[1], warmPt[2], smoothstep(0, 1, tHot)));
        }
        const baseSub = mixTo(C0, bg, r1, 0.34 + 0.52 * tActive + Math.max(0, ringWave) * 0.18);
        return pxRgb(tHot > 0 ? mixTo(C0, baseSub, accent, tHot * tHot * 0.22) : baseSub);
      }
      const tLow = clamp01(energy / 0.30);
      if (isCore && ringWave > 0.35 - 0.35 * tLow && hCell < 0.12 + 0.68 * tLow) {
        return pxRgb(tLow > 0.65 && ringWave > 0.72 ? mixTo(C0, r1, r2, (tLow - 0.65) * 1.8) : r1);
      }
      return pxRgb(tLow > 0.4 ? mixTo(C0, bg, r1, (tLow - 0.4) * 0.3) : bg);
    }

    case 'risograph_2drum': {
      // 2-Drum Soy Ink Risograph Overprint (Fluorescent Vermilion + Federal Blue on Warm Paper):
      // paper (246, 241, 231), blue ink (24, 52, 94), red ink (255, 68, 52)
      if (!inside) return s.constructionMask > 0.55 ? pxRgb(mix6To(C0, 246, 241, 231, 24, 52, 94, 0.28)) : px(246, 241, 231);
      const grain = detHash01(s.x, s.y, 901) * 0.18;
      const blueDensity = s.partId === PART_ACCENT ? 0.08 : clamp01((1 - s.luma) * 0.95 + grain - 0.1);
      const redDensity = s.partId === PART_ACCENT ? 0.95 : clamp01(s.rimMask * 0.85 + (s.nx > 0.15 ? 0.55 : 0.05) + grain - 0.12);
      const blueHit = blueDensity > bayer;
      const redHit = redDensity > ((BAYER4[(((s.y + 1) & 3) << 2) | ((s.x + 2) & 3)]) / 15);
      let r = 246;
      let g = 241;
      let b = 231;
      if (blueHit) {
        r = Math.round((r * 24) / 255);
        g = Math.round((g * 52) / 255);
        b = Math.round((b * 94) / 255);
      }
      if (redHit) {
        r = Math.round((r * 255) / 255);
        g = Math.round((g * 68) / 255);
        b = Math.round((b * 52) / 255);
      }
      return px(r, g, b);
    }

    case 'quadtree_reticle': {
      // Hierarchical 16px / 8px `[+]` target reticle subdivision
      const cell = inside && (s.rimMask > 0.35 || s.partId === PART_ACCENT) ? 8 : 16;
      const lx = ((s.x % cell) + cell) % cell;
      const ly = ((s.y % cell) + cell) % cell;
      const border = lx === 0 || ly === 0;
      const mid = cell >> 1;
      const cross = (lx === mid && Math.abs(ly - mid) <= 2) || (ly === mid && Math.abs(lx - mid) <= 2);
      if (!inside) {
        const bgCross = cross && cell === 16 ? 0.16 : border ? 0.06 : 0;
        return pxRgb(mix6To(C0, 7, 8, 12, cyan[0], cyan[1], cyan[2], bgCross));
      }
      if (s.partId === PART_ACCENT) return pxRgb(vermilion);
      if (border) return px(32, 82, 112);
      return cross ? pxRgb(cyan) : pxRgb(rampTo(C0, ramp, s.luma * 0.75));
    }

    case 'crt_aperture_grille': {
      // RGB Aperture Grille + Scanline Beam Mask
      const scan = s.y % 3 === 0 ? 0.62 : 1.0;
      const sub = s.x % 3;
      const base: RgbIn = inside
        ? s.partId === PART_ACCENT
          ? vermilion
          : rampTo(C0, ramp, s.luma)
        : mix6To(C0, 6, 7, 10, 20, 32, 52, s.constructionMask * 0.35);
      const maskR = sub === 0 ? 1.18 : 0.78;
      const maskG = sub === 1 ? 1.18 : 0.78;
      const maskB = sub === 2 ? 1.18 : 0.78;
      return px(
        Math.min(255, Math.round(base[0] * scan * maskR)),
        Math.min(255, Math.round(base[1] * scan * maskG)),
        Math.min(255, Math.round(base[2] * scan * maskB)),
      );
    }

    case 'xray_4pass': {
      // Technical Surface Normal + PartID Isoline X-Ray
      if (!inside) return pxRgb(mix6To(C0, 6, 9, 18, cyan[0], cyan[1], cyan[2], s.constructionMask * 0.28));
      if (s.rimMask > 0.68) return px(255, 255, 255);
      return px(Math.round((s.nx * 0.5 + 0.5) * 235 + 20), Math.round((s.ny * 0.5 + 0.5) * 235 + 20), Math.round((s.nz * 0.5 + 0.5) * 255));
    }

    case 'sakuga_impact_strobe': {
      // Yutaka Nakamura Raw Sakuga Impact Frame: radial speed lines + stark black/white/vermilion genga
      if (inside && s.partId === PART_ACCENT) return pxRgb(vermilion);
      const cx = s.width * 0.5;
      const cy = s.height * 0.5;
      const ang = atan2(s.y - cy, s.x - cx);
      const ray = sin(ang * 48 + detHash01(Math.floor((ang + PI) * 24), 1, 77) * 2.5);
      if (!inside) return ray > 0.86 ? px(244, 239, 230) : px(5, 5, 7);
      return s.rimMask > 0.52 ? px(255, 59, 47) : s.luma > 0.42 || ray > 0.45 ? px(255, 255, 255) : px(5, 5, 7);
    }

    case 'punk_halftone':
    case 'comic_benday_dot': {
      // Rotated 30-deg halftone Ben-Day dot screen + crisp black contour ink
      if (!inside) return pxRgb(bg);
      if (s.rimMask > 0.65) return px(10, 10, 14);
      if (s.partId === PART_ACCENT) return pxRgb(vermilion);
      const cell = cartridge.glslPreset.cellPx;
      const rx = (s.x * 0.8660254 - s.y * 0.5) / cell;
      const ry = (s.x * 0.5 + s.y * 0.8660254) / cell;
      const fx = rx - Math.floor(rx) - 0.5;
      const fy = ry - Math.floor(ry) - 0.5;
      const dist = hypot(fx, fy) * 1.414;
      return pxRgb(dist < (1 - s.luma) * 0.92 ? accent : vellum);
    }

    case 'affine_rgb555_dither': {
      // 32-bit console-style 4x4 ordered dither + 5-bit RGB555 color quantizer
      const raw: RgbIn = inside
        ? s.partId === PART_ACCENT
          ? vermilion
          : rampTo(C0, ramp, clamp01(s.luma + (bayer - 0.5) * 0.22))
        : bg;
      const d = Math.round((bayer - 0.5) * 7);
      return px(Math.min(255, ((raw[0] + d) >> 3) << 3), Math.min(255, ((raw[1] + d) >> 3) << 3), Math.min(255, ((raw[2] + d) >> 3) << 3));
    }

    default: {
      // Shared ramp quantizer for y2k_lcd_scan / linocut_chisel / causal_datamosh (Bayer only as a safety net)
      if (!inside) return pxRgb(mixTo(C0, bg, accent, s.constructionMask * 0.18));
      if (s.partId === PART_ACCENT) return pxRgb(accent);
      let tone = s.luma;
      if (kernel === 'linocut_chisel') {
        const groove = (s.x + s.y) % 5 === 0 && tone > 0.25 && tone < 0.72;
        tone = groove ? 0.1 : tone;
      } else if (kernel === 'y2k_lcd_scan') {
        tone = s.y % 2 === 0 ? tone * 1.08 : tone * 0.84;
      } else if (kernel === 'causal_datamosh') {
        const blockTear = ((s.y >> 3) % 7 === 0) ? 0.35 : 0;
        tone = clamp01(tone + blockTear);
      } else {
        tone = clamp01(tone + (bayer - 0.5) * 0.18);
      }
      return pxRgb(rampTo(C0, ramp, tone));
    }
  }
}

function clamp01(v: number): number {
  return v < 0 ? 0 : v > 1 ? 1 : v;
}

/** `x^y` for `x >= 0` through detMath `exp`/`log` (never `Math.pow`). */
function detPow(x: number, y: number): number {
  return x > 0 ? exp(y * log(x)) : 0;
}
