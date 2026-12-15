/**
 * Curated Style Roster & Medium Suitability Router (`cartridgeRoster.ts`).
 *
 * Maps all 33 canonical IDs by medium suitability without mutating `STYLE_CARTRIDGES`
 * object literals (preserving 100% of pinned receipts & goldens):
 *  - `tier_a_hero_motion` (8): True 60fps 3D Cinema & Surface-Anchored Hero Styles (`cinema_60fps`).
 *  - `tier_b_still_web` (13): Print, Poster, Schematic & Web-Layout Styles (`still_poster_only` | `web_hero_ui`).
 *  - `tier_c_optic_accent` (12): Composable Camera Optics, Retro Display Lenses & Timing Interrupts (`accent_optic`).
 *  - `tier_d_merged_retired` (0): Retained in type union for backwards-compatible schema/receipts after v14 overhauls.
 */
import { LEGACY_STYLE_CARTRIDGE_ID_ALIASES } from './styleCartridges.ts';

export type RosterTier =
  | 'tier_a_hero_motion'
  | 'tier_b_still_web'
  | 'tier_c_optic_accent'
  | 'tier_d_merged_retired';

export type MotionSuitability =
  | 'cinema_60fps'
  | 'still_poster_only'
  | 'web_hero_ui'
  | 'accent_optic'
  | 'retired_alias';

export type RenderIntentKind = 'motion_60fps' | 'still_poster' | 'web_hero' | 'optic_accent' | 'any';

export interface CartridgeRosterEntry {
  readonly id: string;
  readonly tier: 'free_core' | 'pro_studio';
  readonly rosterTier: RosterTier;
  readonly motionSuitability: MotionSuitability;
  readonly activeInDefaultPicker: boolean;
  readonly canonicalReplacementId?: string;
  readonly recommendedPairId?: string;
  readonly mediumSummary: string;
}

export const CARTRIDGE_ROSTER_ENTRIES: readonly CartridgeRosterEntry[] = [
  // ---------------- Tier A: 8 Motion-Capable Hero Styles (cinema_60fps) ----------------
  {
    id: 'dore_engraving',
    tier: 'free_core',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    mediumSummary: 'Surface-anchored octave-nested wood engraving on warm cotton rag (60fps slow push-ins & 4K plates).',
  },
  {
    id: 'sfumato_violet_portal',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    recommendedPairId: 'chiaroscuro_statue',
    mediumSummary: 'Swim-free soft-terminator sfumato mist and atmospheric depth grading built for 60fps cinema.',
  },
  {
    id: 'raymarched_pbr_noir',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    recommendedPairId: 'hyperbloom_fluted_halation',
    mediumSummary: 'Wet-basalt per-part GGX noir, analytic spot-fog, and 3-wavelength Cauchy crystal dispersion.',
  },
  {
    id: 'pointcloud_depth_relight',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    mediumSummary: 'Solid-core Pass-0 occluded topographic 3D LiDAR contour scan with positional 3D torch relighting.',
  },
  {
    id: 'chiaroscuro_statue',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    recommendedPairId: 'sfumato_violet_portal',
    mediumSummary: 'Baroque tenebrism portrait & bust lighting with crisp cast-shadow counterchange and physical stone tooth.',
  },
  {
    id: 'dreamscape_sunlit_portal',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    mediumSummary: 'Hue-preserving sunlit architecture with cool sky-fill umbra and cotton-rag micro-relief.',
  },
  {
    id: 'cybersigil_chrome',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    mediumSummary: 'World-anchored analytic 3D chrome reflections for hard-surface relics, blades, and live web rigs.',
  },
  {
    id: 'vector_surrealism_totem',
    tier: 'pro_studio',
    rosterTier: 'tier_a_hero_motion',
    motionSuitability: 'cinema_60fps',
    activeInDefaultPicker: true,
    mediumSummary: 'Crisp outer/crease keyline + multi-material flat cel ramps for rigid props and architectural loops.',
  },

  // ---------------- Tier B: 13 Print, Poster, Schematic & Web Styles ----------------
  {
    id: 'maritime_1bit_stipple',
    tier: 'free_core',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'True 1-bit dithering cluster stipple on warm stock for memory plates and chapter title cards.',
  },
  {
    id: 'sobel_ascii',
    tier: 'free_core',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'web_hero_ui',
    activeInDefaultPicker: true,
    mediumSummary: 'Structure-tensor edge-directed ASCII glyph lattice for interactive web rigs and terminal dissolves.',
  },
  {
    id: 'risograph_2ink',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: '2-drum 15/75-deg rotated-AM Risograph overprint with physical drum slip and held-12fps print boil.',
  },
  {
    id: 'carved_linocut',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'Two-block sumi key + vermilion spot woodblock print with carved woodgrain valley relief.',
  },
  {
    id: 'neoswiss_architectural_grid',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'Swiss typographic drafting grid + dark-ink swell-line specimen engraving on rag stock.',
  },
  {
    id: 'art_deco_gilded_sunburst',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: '80%+ velvet-black lost-edge relief with razor 2px gilded brass and moonlight rim carves.',
  },
  {
    id: 'cad_cutaway',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'Architectural orthographic section cutaway with per-material hatch caps and drafting leaders.',
  },
  {
    id: 'comic_halftone_12fps',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: '5-ink spot comic splash panel with rotated Ben-Day screen and stepped 12fps hold clock.',
  },
  {
    id: 'kdesign_kinetic_bento',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'web_hero_ui',
    activeInDefaultPicker: true,
    mediumSummary: 'Modular bento poster & codex layout engine with aspect-safe spot-color cells.',
  },
  {
    id: 'acidwave_liquid_chrome',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'Sculpted 3D liquid mercury with capillary pinch bridges, multi-bounce chrome, and glossy obsidian rave grid.',
  },
  {
    id: 'vermilion_punk_zine',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'Sculpted 3D SDF mask and 2-ink photocopy punk zine spread with rotated Ben-Day halftone.',
  },
  {
    id: 'chalk_stipple_biolum',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'still_poster_only',
    activeInDefaultPicker: true,
    mediumSummary: 'Grainy 5-color dry-chalk stipple on dark paper stock with luminous bioluminescent highlights.',
  },
  {
    id: 'solarized_y2k_ui',
    tier: 'pro_studio',
    rosterTier: 'tier_b_still_web',
    motionSuitability: 'web_hero_ui',
    activeInDefaultPicker: true,
    mediumSummary: 'Biomorphic translucent media deck and dot-matrix LCD display chrome for editorial web layouts.',
  },

  // ---------------- Tier C: 12 Composable Camera Optics, Retro Display Lenses & Beat Accents ----------------
  {
    id: 'raw_sakuga_impact',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'raymarched_pbr_noir',
    mediumSummary: 'Stateless 3-4 frame stark black/white/vermilion impact interrupt layered on climax hits.',
  },
  {
    id: 'hyperbloom_fluted_halation',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'raymarched_pbr_noir',
    mediumSummary: 'Composable T2 refractive fluted-glass pane + exposure halation optic over any base style.',
  },
  {
    id: 'technical_xray_4pass',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'cad_cutaway',
    mediumSummary: 'Two-sided Beer-Lambert translucent thickness loupe and crystal scan-wipe optic.',
  },
  {
    id: 'spark_contour_mythic',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'raymarched_pbr_noir',
    mediumSummary: 'Facet-ridge gold/cyan spark-comet reveal optic as 3D crystal shards materialize.',
  },
  {
    id: 'angelcore_silver_foil',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'dore_engraving',
    mediumSummary: 'Stamped hot-foil die & surface-anchored star-glint accent over matte engraving/print stocks.',
  },
  {
    id: 'causal_datamosh',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'sfumato_violet_portal',
    mediumSummary: 'Rig-motion-vector 4-frame I-frame drop transition between memory laps and match-cuts.',
  },
  {
    id: 'quadtree_reticles',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'sobel_ascii',
    mediumSummary: 'Localized target-acquisition conforming quadtree reticle window (never full-frame mosaic).',
  },
  {
    id: 'webcore_mixed_collage',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'risograph_2ink',
    mediumSummary: 'Archival public-domain match-cut collage framing and <=2s memory-fragment interstitials.',
  },
  {
    id: 'haunted_phosphor',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'raymarched_pbr_noir',
    mediumSummary: 'Gate-10-clean 1998 VHS night-vision phosphor grain and surveillance camera optic.',
  },
  {
    id: 'crt_shadow_mask',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'sobel_ascii',
    mediumSummary: 'Physical CRT aperture-grille RGB triad shadow-mask optics with curved glass lamp glare.',
  },
  {
    id: 'affine_vertex_wobble',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'vector_surrealism_totem',
    mediumSummary: '32-bit hardware RGB555 ordered dither and affine vertex-snap lens pass.',
  },
  {
    id: 'liminal_digicam_monolith',
    tier: 'pro_studio',
    rosterTier: 'tier_c_optic_accent',
    motionSuitability: 'accent_optic',
    activeInDefaultPicker: true,
    recommendedPairId: 'raymarched_pbr_noir',
    mediumSummary: '2004 CCD green-grain liminal digicam optics with subtle DCT block micro-quantization.',
  },
] as const;

const ROSTER_BY_ID: Readonly<Record<string, CartridgeRosterEntry>> = Object.fromEntries(
  CARTRIDGE_ROSTER_ENTRIES.map((e) => [e.id, e]),
);

/** Look up roster metadata for any canonical or legacy cartridge id. */
export function getCartridgeRosterEntry(idOrAlias: string): CartridgeRosterEntry | undefined {
  const canonical = (LEGACY_STYLE_CARTRIDGE_ID_ALIASES as Readonly<Record<string, string>>)[idOrAlias] ?? idOrAlias;
  return Object.hasOwn(ROSTER_BY_ID, canonical) ? ROSTER_BY_ID[canonical] : undefined;
}

/** List curated active cartridge IDs by role (excludes Tier-D retired aliases by default). */
export function listCuratedCartridgeIds(
  opts: {
    readonly motionOnly?: boolean;
    readonly stillOrWebOnly?: boolean;
    readonly includeOptics?: boolean;
    readonly includeRetired?: boolean;
  } = {},
): string[] {
  return CARTRIDGE_ROSTER_ENTRIES.filter((e) => {
    if (!opts.includeRetired && e.rosterTier === 'tier_d_merged_retired') return false;
    if (opts.motionOnly) return e.rosterTier === 'tier_a_hero_motion';
    if (opts.stillOrWebOnly) return e.rosterTier === 'tier_b_still_web';
    if (!opts.includeOptics && e.rosterTier === 'tier_c_optic_accent') return false;
    return true;
  }).map((e) => e.id);
}

/**
 * Automatically route a requested cartridge ID to an appropriate medium-native host
 * when the caller's intent conflicts with medium physics (e.g. requesting a flat poster
 * cutout `F33` or a 3-frame `D19` impact strobe for a continuous 60fps 3D animation).
 * Pass `allowRawOverride: true` to bypass routing.
 */
export function routeCartridgeForIntent(
  requestedId: string,
  intent: RenderIntentKind,
  opts: { readonly allowRawOverride?: boolean } = {},
): {
  readonly effectiveId: string;
  readonly accentOpticId?: string;
  readonly rerouted: boolean;
  readonly rosterEntry?: CartridgeRosterEntry;
  readonly reason?: string;
} {
  const entry = getCartridgeRosterEntry(requestedId);
  if (!entry) return { effectiveId: requestedId, rerouted: false };
  if (opts.allowRawOverride) return { effectiveId: entry.id, rerouted: false, rosterEntry: entry };

  if (entry.rosterTier === 'tier_d_merged_retired' && entry.canonicalReplacementId) {
    const target = getCartridgeRosterEntry(entry.canonicalReplacementId);
    return {
      effectiveId: entry.canonicalReplacementId,
      rerouted: true,
      rosterEntry: target ?? entry,
      reason: `${entry.id} is consolidated into ${entry.canonicalReplacementId} (${entry.mediumSummary})`,
    };
  }

  if (intent === 'motion_60fps') {
    if (entry.rosterTier === 'tier_c_optic_accent') {
      const host = entry.recommendedPairId ?? 'dore_engraving';
      return {
        effectiveId: host,
        accentOpticId: entry.id,
        rerouted: true,
        rosterEntry: getCartridgeRosterEntry(host) ?? entry,
        reason: `${entry.id} is a composable optic/beat accent; paired automatically over motion-native host ${host}.`,
      };
    }
    if (entry.motionSuitability === 'still_poster_only') {
      const fallbackMotion = entry.tier === 'free_core' ? 'dore_engraving' : 'sfumato_violet_portal';
      return {
        effectiveId: fallbackMotion,
        rerouted: true,
        rosterEntry: getCartridgeRosterEntry(fallbackMotion) ?? entry,
        reason: `${entry.id} is scope-locked to still_poster_only (breaks 60fps 3D primitive motion); routed to ${fallbackMotion} (pass allowRawOverride: true to force).`,
      };
    }
  }

  return { effectiveId: entry.id, rerouted: false, rosterEntry: entry };
}
