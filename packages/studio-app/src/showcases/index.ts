/** Registry of the bespoke Style Cartridge showcase renders (`A01..F33`), always mirroring `STYLE_CARTRIDGES`. */
import { STYLE_CARTRIDGE_BY_ID } from '@sakugra/contracts';
import { SHOWCASE as A01 } from './a01_cybersigil_chrome.ts';
import { SHOWCASE as A02 } from './a02_solarized_y2k_ui.ts';
import { SHOWCASE as A03 } from './a03_haunted_phosphor.ts';
import { SHOWCASE as A04 } from './a04_vermilion_punk_zine.ts';
import { SHOWCASE as A05 } from './a05_angelcore_silver_foil.ts';
import { SHOWCASE as B06 } from './b06_dore_engraving.ts';
import { SHOWCASE as B07 } from './b07_maritime_1bit_stipple.ts';
import { SHOWCASE as B08 } from './b08_carved_linocut.ts';
import { SHOWCASE as B09 } from './b09_chiaroscuro_statue.ts';
import { SHOWCASE as B10 } from './b10_risograph_2ink.ts';
import { SHOWCASE as C11 } from './c11_sobel_ascii.ts';
import { SHOWCASE as C12 } from './c12_quadtree_reticles.ts';
import { SHOWCASE as C13 } from './c13_causal_datamosh.ts';
import { SHOWCASE as C14 } from './c14_crt_shadow_mask.ts';
import { SHOWCASE as C15 } from './c15_technical_xray_4pass.ts';
import { SHOWCASE as D16 } from './d16_raymarched_pbr_noir.ts';
import { SHOWCASE as D17 } from './d17_affine_vertex_wobble.ts';
import { SHOWCASE as D18 } from './d18_comic_halftone_12fps.ts';
import { SHOWCASE as D19 } from './d19_raw_sakuga_impact.ts';
import { SHOWCASE as D20 } from './d20_cad_cutaway.ts';
import { SHOWCASE as E21 } from './e21_webcore_mixed_collage.ts';
import { SHOWCASE as E22 } from './e22_liminal_digicam_monolith.ts';
import { SHOWCASE as E23 } from './e23_sfumato_violet_portal.ts';
import { SHOWCASE as E24 } from './e24_chalk_stipple_biolum.ts';
import { SHOWCASE as E25 } from './e25_pointcloud_depth_relight.ts';
import { SHOWCASE as F26 } from './f26_acidwave_liquid_chrome.ts';
import { SHOWCASE as F27 } from './f27_kdesign_kinetic_bento.ts';
import { SHOWCASE as F28 } from './f28_dreamscape_sunlit_portal.ts';
import { SHOWCASE as F29 } from './f29_hyperbloom_fluted_halation.ts';
import { SHOWCASE as F30 } from './f30_neoswiss_architectural_grid.ts';
import { SHOWCASE as F31 } from './f31_vector_surrealism_totem.ts';
import { SHOWCASE as F32 } from './f32_spark_contour_mythic.ts';
import { SHOWCASE as F33 } from './f33_art_deco_gilded_sunburst.ts';
import type { ShowcaseRenderOptions } from './showcaseOptions.ts';

export type { ShowcaseRenderOptions, ShowcaseView } from './showcaseOptions.ts';
export { showcaseView } from './showcaseOptions.ts';

export interface Showcase {
  readonly code: string;
  readonly id: string;
  readonly title: string;
  readonly subject: string;
  /** Showcases that predate `ShowcaseRenderOptions` ignore `opts` (A01, B10 and E23 honour it). */
  render(width?: number, height?: number, opts?: ShowcaseRenderOptions): Uint8Array;
}

const GROUP_A: readonly Showcase[] = [A01, A02, A03, A04, A05];
const GROUP_B: readonly Showcase[] = [B06, B07, B08, B09, B10];
const GROUP_C: readonly Showcase[] = [C11, C12, C13, C14, C15];
const GROUP_D: readonly Showcase[] = [D16, D17, D18, D19, D20];
const GROUP_E: readonly Showcase[] = [E21, E22, E23, E24, E25];
/** F33 Art Deco is always exported (its plate is baked) but only registered once `@sakugra/contracts` carries the cartridge. */
export const F33_SHOWCASE: Showcase = F33;
/** Group F — Optical, Poster & Surreal (`F26..F32`, plus `F33` when the contracts registry has it). */
export const GROUP_F_SHOWCASES: readonly Showcase[] = [F26, F27, F28, F29, F30, F31, F32, ...(F33.id in STYLE_CARTRIDGE_BY_ID ? [F33] : [])];

/** Registry order `A01..F33`. */
export const ALL_SHOWCASES: readonly Showcase[] = [...GROUP_A, ...GROUP_B, ...GROUP_C, ...GROUP_D, ...GROUP_E, ...GROUP_F_SHOWCASES];

/** Deck order: newest group first (`E21..E25`, `D16..D20`, `C11..C15`, `B06..B10`, `A01..A05`). */
export const GROUP_E_FIRST_SHOWCASES: readonly Showcase[] = [...GROUP_E, ...GROUP_D, ...GROUP_C, ...GROUP_B, ...GROUP_A];

/** Lookup by cartridge id (same ids as `STYLE_CARTRIDGES`). */
export const SHOWCASE_BY_ID: Readonly<Record<string, Showcase>> = Object.fromEntries(ALL_SHOWCASES.map((s) => [s.id, s]));
