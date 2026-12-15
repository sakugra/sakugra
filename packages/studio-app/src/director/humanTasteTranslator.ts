/**
 * Plain-English taste notes -> parameter changes, plus the Gate 10 atmosphere budget per Style Cartridge.
 * Pure and deterministic: keyword rules only, no I/O.
 */
import { STYLE_CARTRIDGES, clampPercent, type CompanionEnvironmentMode } from '@sakugra/contracts';
import type { Gate10VibeProfile } from '../../../../tools/sakugra-gate/src/gate10Readability.ts';

export const CARTRIDGE_VIBE_PROFILES: Readonly<Record<string, Gate10VibeProfile>> = {
  cybersigil_chrome: 'clean_technical',
  solarized_y2k_ui: 'clean_technical',
  haunted_phosphor: 'analog_grit',
  vermilion_punk_zine: 'print_grain',
  angelcore_silver_foil: 'clean_technical',
  dore_engraving: 'print_grain',
  maritime_1bit_stipple: 'raw_stipple',
  carved_linocut: 'print_grain',
  chiaroscuro_statue: 'tenebrist_noir',
  risograph_2ink: 'print_grain',
  sobel_ascii: 'raw_stipple',
  quadtree_reticles: 'clean_technical',
  causal_datamosh: 'analog_grit',
  crt_shadow_mask: 'analog_grit',
  technical_xray_4pass: 'clean_technical',
  raymarched_pbr_noir: 'tenebrist_noir',
  affine_vertex_wobble: 'analog_grit',
  comic_halftone_12fps: 'print_grain',
  raw_sakuga_impact: 'analog_grit',
  cad_cutaway: 'clean_technical',
  webcore_mixed_collage: 'analog_grit',
  liminal_digicam_monolith: 'analog_grit',
  sfumato_violet_portal: 'tenebrist_noir',
  chalk_stipple_biolum: 'analog_grit',
  pointcloud_depth_relight: 'raw_stipple',
  acidwave_liquid_chrome: 'clean_technical',
  kdesign_kinetic_bento: 'clean_technical',
  dreamscape_sunlit_portal: 'print_grain',
  hyperbloom_fluted_halation: 'clean_technical',
  neoswiss_architectural_grid: 'clean_technical',
  vector_surrealism_totem: 'clean_technical',
  spark_contour_mythic: 'print_grain',
  art_deco_gilded_sunburst: 'tenebrist_noir',
};

export const vibeProfileFor = (cartridgeId: string | null | undefined): Gate10VibeProfile => CARTRIDGE_VIBE_PROFILES[cartridgeId ?? ''] ?? 'print_grain';

export interface HumanDirectionCurrent {
  readonly grit: number;
  readonly detail: number;
  readonly environmentMode: CompanionEnvironmentMode;
  readonly cartridgeId?: string | null;
}

export interface HumanDirectionDeltas {
  grit?: number;
  detail?: number;
  environmentMode?: CompanionEnvironmentMode;
  cartridgeId?: string;
  /** Multiplier on subject size: 0.8 = zoom out 20%. */
  zoom?: number;
  /** Multiplier on motion speed: below 1 is slower. */
  pace?: number;
  warmFlare?: boolean;
}

export function translateHumanDirection(instruction: string, current: HumanDirectionCurrent): { deltas: HumanDirectionDeltas; understood: boolean; humanSummary: string } {
  const t = String(instruction ?? '').toLowerCase();
  const d: HumanDirectionDeltas = {};
  const said: string[] = [];
  const has = (re: RegExp): boolean => re.test(t);

  const setGrit = (v: number, words: string): void => {
    d.grit = clampPercent(v, current.grit);
    said.push(`${words} (grit ${d.grit} of 100)`);
  };
  // Order matters: "less grain" and "keep the grain" both contain "grain".
  if (has(/\b(less|no|reduce|remove|drop)\s+(?:the\s+)?(grain|grit|noise|texture|dirt)|\btoo\s+(gritty|grainy|noisy|dirty|rough)\b|\bcleaner\b|\bsmoother\b/)) setGrit(current.grit - 20, 'Cleaned up the texture');
  else if (has(/\b(keep|hold|preserve|love|stay)\b[^.,;]*\b(grain|grit|raw|texture|rough)/)) setGrit(Math.max(current.grit, 70), 'Kept the raw grain');
  else if (has(/\btoo\s+(clean|smooth|polished|digital|sterile)\b|\b(grain|grainier|grit|grittier|rawer|rougher|dirtier|texture)\b/)) setGrit(current.grit + 20, 'Added more raw texture');

  if (has(/\b(burnt|flare|ember|torch|firelight|warmer)\b/)) {
    d.environmentMode = 'raking_torch';
    d.warmFlare = has(/\b(burnt|flare|ember)\b/);
    said.push(d.warmFlare ? 'Added a warm burnt flare' : 'Warmed it with low torch light');
  } else if (has(/\b(wet|rain|rainy|night|moody|moodier|storm)\b/)) {
    d.environmentMode = 'wet_night';
    d.warmFlare = false;
    said.push('Moved it into a wet night');
  } else if (has(/\b(dry|daylight|daytime|brighter|paper)\b/)) {
    d.environmentMode = 'dry_rag';
    d.warmFlare = false;
    said.push('Brought it back to dry daylight on paper');
  }

  if (has(/\bless\s+(busy|detail|cluttered)|\btoo\s+(busy|much|cluttered|detailed)\b|\b(simpler|simplify|calmer|declutter)\b/)) {
    d.detail = clampPercent(current.detail - 20, current.detail);
    said.push(`Made it less busy (detail ${d.detail} of 100)`);
  } else if (has(/\bmore\s+detail|\b(finer|sharper|busier|richer)\b/)) {
    d.detail = clampPercent(current.detail + 20, current.detail);
    said.push(`Added finer detail (detail ${d.detail} of 100)`);
  }

  const zoom = /\b(zoom\s*(?:out|in)|pull\s+(?:back|out)|push\s+in|closer|wider|farther|further)\b(?:\D{0,12}?(\d{1,2})\s*(?:%|percent))?/.exec(t);
  if (zoom) {
    const pct = zoom[2] ? Number(zoom[2]) : 15;
    const inward = /in|closer/.test(zoom[1]);
    d.zoom = Math.round((inward ? 1 + pct / 100 : 1 - pct / 100) * 100) / 100;
    said.push(`${inward ? 'Moved closer' : 'Pulled back'} by ${pct}%`);
  }

  if (has(/\b(slower|slow\s+down|heavy|heavier|weightier)\b/)) {
    d.pace = 0.75;
    said.push('Slowed the pace so moves feel heavy');
  } else if (has(/\b(faster|snappier|quicker|speed\s+up)\b/)) {
    d.pace = 1.25;
    said.push('Quickened the pace');
  }

  const code = /\b([a-f]\d{2})\b/.exec(t)?.[1]?.toUpperCase();
  const style = STYLE_CARTRIDGES.find((c) => c.shortCode.split(' ')[0] === code || t.includes(c.id) || t.includes(c.title.toLowerCase()));
  if (style) {
    d.cartridgeId = style.id;
    said.push(`Switched the style to ${style.title}`);
  }

  const understood = said.length > 0;
  const humanSummary = understood
    ? `${said.join('. ')}.`
    : 'Nothing changed because I could not read that note. Try words like grain, wet night, warmer, less busy, zoom out 20% or slower.';
  return { deltas: d, understood, humanSummary };
}
