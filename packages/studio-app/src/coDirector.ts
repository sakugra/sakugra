/**
 * SAKUGRA Co-Director (`coDirector.ts`) — pure deterministic idea planner + Human Mocap Coach.
 *
 * Maps any natural-language idea onto the best of the `STYLE_CARTRIDGES` (33 cartridges, A01-F33), a rig/prop/camera
 * recipe, a per-style body-movement profile, the best-fit engine methods (M0.1-M4.1), and a
 * step-by-step human performance script. No Node imports, no randomness: the same
 * idea string always yields the same plan (safe for MCP App iframes, workers and CLI alike).
 */
import {
  CINEMA_CAMERA_MODES,
  STYLE_CARTRIDGES,
  STYLE_CARTRIDGE_BY_ID,
  getCartridgeRosterEntry,
  resolveStyleCartridge,
  routeCartridgeForIntent,
  type CartridgeRosterEntry,
  type RenderIntentKind,
  type StyleCartridgeSpec,
} from '@sakugra/contracts';
import { routeSubjectToGeometryLane, type SubjectRouteDecision } from '@sakugra/rig-core';
import {
  buildPerceivedEffortDetails,
  curateIdeaPlan,
  type PerceivedEffortDetail,
  type RestraintDecision,
} from './director/restraintGuard.ts';
import { AntiRepeatHistory, DEFAULT_ANTI_REPEAT_HISTORY } from './director/antiRepeatHistory.ts';

export type MocapMode = 'hand' | 'face' | 'full_body';
type CameraMode = (typeof CINEMA_CAMERA_MODES)[number];

/** Keyword cues per cartridge id (normalized lowercase words / phrases). */
const CARTRIDGE_CUES: Readonly<Record<string, readonly string[]>> = {
  cybersigil_chrome: ['chrome', 'sigil', 'cybersigil', 'metal', 'metallic', 'tattoo', 'cyber'],
  solarized_y2k_ui: ['y2k', 'lcd', 'media player', 'solar', 'solarized', 'mp3 player', 'aero'],
  haunted_phosphor: ['ghost', 'haunted', 'phosphor', 'spooky', 'horror', 'eerie', 'creepy'],
  vermilion_punk_zine: ['punk', 'zine', 'xerox', 'collage', 'riot', 'photocopy'],
  angelcore_silver_foil: ['angel', 'angelcore', 'halo', 'silver', 'foil', 'holy', 'wings', 'sparkle'],
  dore_engraving: ['engraving', 'engraved', 'etching', 'dore', 'biblical', 'inferno', 'classical', 'pen and ink'],
  maritime_1bit_stipple: ['1 bit', '1bit', 'one bit', 'maritime', 'dither', 'stipple', 'nautical', 'ship'],
  carved_linocut: ['woodblock', 'woodcut', 'linocut', 'lino', 'carved', 'ukiyo', 'block print'],
  chiaroscuro_statue: ['statue', 'marble', 'chiaroscuro', 'baroque', 'caravaggio', 'sculpture', 'bust'],
  risograph_2ink: ['riso', 'risograph', 'two ink', '2 ink', 'poster', 'pastel', 'screenprint'],
  sobel_ascii: ['ascii', 'terminal', 'text art', 'hacker', 'matrix', 'console'],
  quadtree_reticles: ['hud', 'reticle', 'target', 'targeting', 'quadtree', 'drone', 'tracking', 'lock on'],
  causal_datamosh: ['datamosh', 'glitch', 'breakcore', 'corrupt', 'corrupted', 'mosh', 'pixel sort'],
  crt_shadow_mask: ['crt', 'tv', 'television', 'arcade', 'scanline', 'scanlines', 'vhs', 'retro tv'],
  technical_xray_4pass: ['x ray', 'xray', 'skeleton', 'bones', 'medical', 'scan', 'see through'],
  raymarched_pbr_noir: ['noir', 'detective', 'rain', 'raymarch', 'raymarched', 'moody', 'neon rain'],
  affine_vertex_wobble: ['32 bit', '32bit', 'retro console', 'low poly', 'lowpoly', 'affine', 'wobble', '90s game'],
  comic_halftone_12fps: ['comic', 'halftone', 'manga', 'ben day', 'pop art', 'cartoon', 'on twos'],
  raw_sakuga_impact: ['sakuga', 'impact', 'anime', 'slash', 'punch', 'fight', 'action', 'speed lines', 'smear'],
  cad_cutaway: ['blueprint', 'cad', 'cutaway', 'engineering', 'schematic', 'technical drawing', 'mechanism'],
  webcore_mixed_collage: ['webcore', 'weirdcore', 'cutout collage', 'mixed res', 'win98', 'windows 98', 'error popup', 'popup', 'eye in a crt', 'analog horror'],
  liminal_digicam_monolith: ['liminal', 'digicam', 'monolith', 'doorway', 'backrooms', 'jpeg', 'generational loss', 'threshold', 'walk away'],
  sfumato_violet_portal: ['sfumato', 'portal', 'violet', 'dark romantic', 'dark romanticism', 'airbrush', 'mist', 'fog', 'gothic', 'spire', 'wanderer'],
  chalk_stipple_biolum: ['chalk', 'bioluminescent', 'bioluminescence', 'biolum', 'seafoam', 'spores', 'fireflies', 'glowing trail', 'nocturne'],
  pointcloud_depth_relight: ['point cloud', 'pointcloud', 'hologram', 'holographic', 'parallax', 'relight', 'relighting', 'torch', 'diorama', 'living painting'],
  acidwave_liquid_chrome: ['acidwave', 'acid', 'liquid chrome', 'liquid metal', 'mercury', 'metaball', 'metaballs', 'rave', 'chrome blob'],
  kdesign_kinetic_bento: ['korean', 'hangul', 'seoul', 'kdesign', 'k design', 'bento', 'kinetic type', 'kinetic typography', 'modular poster', 'exhibition poster'],
  dreamscape_sunlit_portal: ['dreamscape', 'dreamlike', 'sunlit', 'courtyard', 'archway', 'keyhole arch', 'terracotta', 'surreal architecture', 'cast shadow', 'sea arch'],
  hyperbloom_fluted_halation: ['hyperbloom', 'halation', 'fluted glass', 'reeded glass', 'long exposure', 'peony', 'peonies', 'bouquet', 'light streaks', 'flowers'],
  neoswiss_architectural_grid: ['swiss', 'neo swiss', 'swiss grid', 'international style', 'grotesk', 'grotesque', 'typographic poster', 'architectural grid', 'hairline grid', 'swell line'],
  vector_surrealism_totem: ['surrealism', 'surrealist', 'vector', 'totem', 'penrose', 'escher', 'impossible object', 'optical illusion', 'watcher eyes', 'chalice'],
  spark_contour_mythic: ['spark', 'sparks', 'contour', 'contours', 'mythic', 'mythology', 'founder bust', 'astrolabe', 'penrose totem', 'greek god', 'comet', 'spark trace'],
  art_deco_gilded_sunburst: ['art deco', 'deco', 'gilded', 'gilt', 'sunburst', 'brass', 'ziggurat', 'setback tower', 'chevron', 'jazz age', 'architectural deco', 'fan arch'],
};

/** Fallback when an idea carries no style cue: the house Sakuga style. */
const DEFAULT_CARTRIDGE_ID = 'raw_sakuga_impact';

const MODE_CUES: Readonly<Record<MocapMode, readonly string[]>> = {
  hand: ['hand', 'hands', 'pinch', 'finger', 'fingers', 'palm', 'gesture', 'fist', 'snap', 'wave', 'point', 'brush', 'wrist'],
  face: ['face', 'smile', 'expression', 'lip', 'lips', 'talk', 'talking', 'wink', 'eye', 'eyes', 'portrait', 'blink', 'sing'],
  full_body: ['dance', 'dancing', 'walk', 'run', 'jump', 'kick', 'body', 'pose', 'spin', 'fight', 'punch', 'cape', 'twirl'],
};

const PROP_CUES: readonly { readonly prop: string; readonly cues: readonly string[] }[] = [
  { prop: 'blade_arc (weapon smear on rig hand socket)', cues: ['sword', 'blade', 'katana', 'slash', 'knife'] },
  { prop: 'verlet_cape (cloth-sim Verlet solver)', cues: ['cape', 'cloth', 'scarf', 'flag', 'robe', 'ribbon', 'skirt'] },
  { prop: 'shatter_glass (stage shatterAtPeak)', cues: ['glass', 'shatter', 'break', 'mirror', 'crystal'] },
  { prop: 'volumetric_laser (coaxial cinema laser)', cues: ['laser', 'beam', 'lightsaber'] },
  { prop: 'kitsune_fude_brush (calligraphy stroke spirit)', cues: ['brush', 'ink', 'calligraphy', 'paint', 'fox', 'kitsune'] },
];

const CAMERA_CUES: readonly { readonly mode: CameraMode; readonly cues: readonly string[] }[] = [
  { mode: 'BULLET_TIME_ORBIT', cues: ['bullet time', 'orbit', 'freeze', 'matrix', 'spin around'] },
  { mode: 'VERTIGO_DOLLY_ZOOM', cues: ['vertigo', 'dolly zoom', 'realization', 'shock', 'dread'] },
  { mode: 'WHIP_PAN', cues: ['whip', 'whip pan', 'fast', 'speed', 'slash', 'snap'] },
  { mode: 'SPLINE_DOLLY', cues: ['tracking', 'dolly', 'follow', 'glide', 'reveal', 'revealed'] },
];

function normalize(text: string): string {
  return ` ${text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
}

/** Returns `[matchCount, firstMatchOffset]` (offset = Infinity when nothing matched). */
function scoreCues(norm: string, cues: readonly string[]): [number, number] {
  let score = 0;
  let first = Number.POSITIVE_INFINITY;
  for (const cue of cues) {
    const at = norm.indexOf(normalize(cue));
    if (at >= 0) {
      score += cue.split(' ').length;
      if (at < first) first = at;
    }
  }
  return [score, first];
}

import { STYLE_CHOREOGRAPHY_PROFILES, type StyleChoreographyProfile } from './coDirectorChoreography.ts';
export { STYLE_CHOREOGRAPHY_PROFILES, type StyleChoreographyProfile } from './coDirectorChoreography.ts';

/** One Sakugra engine method card (Mocap Bible Part 4). */
export interface EngineMethodCard {
  readonly id: string;
  readonly layer: 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
  readonly title: string;
  readonly sourceModule: string;
  readonly whenToUse: string;
  readonly whenNotToUse: string;
}

const M = (id: string, layer: EngineMethodCard['layer'], title: string, sourceModule: string, whenToUse: string, whenNotToUse: string): EngineMethodCard => ({
  id,
  layer,
  title,
  sourceModule,
  whenToUse,
  whenNotToUse,
});

export const SAKUGRA_ENGINE_METHODS: readonly EngineMethodCard[] = [
  M('M0.1', 'L0', 'detMath minimax transcendentals + jrInv C1 SO(3) splines', '@sakugra/contracts detMath.ts', 'Every rig, camera, cloth, mocap or cartridge value that feeds a SHA-256 receipt; periodic loops.', 'Unhashed real-time WebAudio DSP where native float intrinsics save CPU.'),
  M('M0.2', 'L0', 'Variable-pressure sumi-ink calligraphy + Kitsune-Fude G-buffer', '@sakugra/contracts calligraphy.ts', 'Brand marks, brush VFX slashes, title cards, tiny pure-SVG hero marks.', 'Dense body copy under 14px (use M0.3 or system fonts).'),
  M('M0.3', 'L0', '2D CSG vector SDF + pixel-clean vector font', '@sakugra/contracts vectorSdf.ts', 'Contact-sheet labels, diagnostic plates, HUD reticles, emblems and sigils.', 'Long-form multi-paragraph prose.'),
  M('M0.4', 'L0', 'Seeded Xoshiro128 PRNG, chunk-stripped codecs + SHA-256 provenance', '@sakugra/contracts prng.ts / png.ts / provenance.ts', 'Every procedural seed and every exported PNG, GIF, SVG or MP4.', 'Never skip it for shipped assets; only scratch previews may go unreceipted.'),
  M('M1.1', 'L1', '5-tube welded superellipse loft + qSlerp joint sweep', '@sakugra/rig-core humanoid.ts / deform.ts', 'Full-body characters, 8-direction sprites, bosses and NPCs.', 'Extreme close-up glTF bends in cinema without cloak/armor shells.'),
  M('M1.2', 'L1', 'Texel-budgeted attire + 5-spoke analytical sphere draping', '@sakugra/rig-core attire.ts', 'Non-trailing clothing, armor plates, tunics, helmets and belts.', 'Long scarves, capes or ribbons needing follow-through (use M1.4).'),
  M('M1.3', 'L1', 'Single-socket weapons, switch-group twins, halo + K=8 smears', '@sakugra/rig-core weapons.ts', 'Swords, spears, daggers, orbital halos and high-speed melee arcs.', 'Props that are not hand-socketed (stage props, world physics).'),
  M('M1.4', 'L1', 'Force Verlet + 14-cycle Poincare periodic cloth', '@sakugra/cloth-sim solver.ts / orbit.ts / wind.ts', 'Scarves, capes, cloaks, ribbons, banners and long hair tufts.', 'Full-body garments over 200 particles (drape with M1.2, add cloth strips).'),
  M('M1.5', 'L1', 'Watertight 16-bone Surface-Nets HeroHandActor', 'studio-app stage/heroHandRig.ts', 'Close-up hand spells, pinch triggers, brush-holding shots, 9:16 hero hands.', 'Full-body shots where the hand is under a few texels.'),
  M('M2.1', 'L2', 'Live 1-Euro smoothing + palmScale hysteresis gestures', '@sakugra/mocap-bridge filter.ts (OneEuro)', 'Live previews, VJ sets, webcam hero cursors and real-time gesture triggers.', 'Offline sprite sheets or baked cinema curves (causal lag; use M2.2).'),
  M('M2.2', 'L2', '8-stage deterministic offline mocap-to-sprite compiler', '@sakugra/mocap-bridge pipeline.ts (runPipeline)', 'Turning phone video or landmark JSON into snappy zero-foot-slide animation.', 'Live interactive feedback (it is zero-phase, needs the whole take; use M2.1).'),
  M('M2.3', 'L2', 'Multi-track single-performer scene overdubbing', 'story-mocap-studio multi_track_mocap.js', 'One performer acting out 2-4 characters, arguments or fight choreography.', 'Single-character shots (one track is enough).'),
  M('M2.4', 'L2', 'Exact O(W*H) silhouette distance dome', '@sakugra/mocap-bridge depthAtlas.ts (silhouetteDistanceDome)', 'Non-humanoid silhouettes and photo cutouts (cats, props, wings, monsters) relit as 2.5D surfaces.', 'Humanoid takes where skeletal landmarks exist (rig them with M1.1/M2.2).'),
  M('M2.5', 'L2', 'Breakcore transient analyzer + 48kHz reverse-capable foley', '@sakugra/mocap-bridge audioBreakcore.ts + @sakugra/sfx-foley', 'Every 60fps stage/cinema MP4, beat-synced strobes, impacts and bullet-time rewinds.', 'Silent still PNG exports.'),
  M('M3.1', 'L3', '8x8 sub-pixel 8-pass sprite kernel + explainTexel', '@sakugra/pixel-renderer raster.ts / render.ts', 'Production sprite sheets (diffuse + normal + emission) and crisp retro icons.', 'Perspective 60fps cinema shots (use M3.3).'),
  M('M3.2', 'L3', 'Hybrid 852-triangle portrait forge + 8-viseme talk strip', '@sakugra/pixel-renderer portrait.ts', 'Zero-AI dialogue portraits, talking heads, VTuber busts and statue faces.', 'Full-body or hand-only shots.'),
  M('M3.3', 'L3', '3-pass Godot Forward+ Vulkan cinema engine', '@sakugra/cinema-gpu cameraRig.ts / moviePipe.ts', '60fps 9:16 reels, music videos, bullet-time orbits, shatters and cutscenes.', 'Pixel-exact sprite sheets (use M3.1).'),
  M('M4.1', 'L4', 'Mechanical proof gates 1-9', '@sakugra/gate + motionAudioDiagnostics.ts', 'Before shipping any sprite sheet or 60fps video: integrity, SHA identity, seams, cloth, sync.', 'Throwaway exploratory previews.'),
];

const METHOD_CUES: Readonly<Record<string, readonly string[]>> = {
  'M0.1': ['loop', 'looping', 'seamless', 'cycle', 'spline'],
  'M0.2': ['calligraphy', 'brush', 'ink', 'sumi', 'logo', 'wordmark', 'title card', 'kitsune', 'fude'],
  'M0.3': ['text', 'label', 'font', 'hud', 'reticle', 'emblem', 'sigil', 'icon', 'diagram', 'typography'],
  'M0.4': ['provenance', 'receipt', 'sha', 'hash', 'zero ai', 'seed'],
  'M1.1': ['character', 'body', 'full body', 'dance', 'walk', 'run', 'jump', 'kick', 'knight', 'npc', 'boss', 'humanoid'],
  'M1.2': ['armor', 'armour', 'helmet', 'tunic', 'skirt', 'clothing', 'outfit', 'costume', 'belt', 'pauldron'],
  'M1.3': ['sword', 'blade', 'katana', 'spear', 'dagger', 'weapon', 'halo', 'slash', 'smear'],
  'M1.4': ['cape', 'cloak', 'scarf', 'ribbon', 'banner', 'flag', 'hair', 'cloth', 'robe'],
  'M1.5': ['hand', 'hands', 'pinch', 'finger', 'fingers', 'palm', 'gesture', 'fist', 'snap', 'spell'],
  'M2.1': ['live', 'real time', 'realtime', 'vj', 'webcam', 'interactive', 'cursor', 'stream'],
  'M2.2': ['sprite', 'sprite sheet', 'offline', 'phone video', 'animation', 'walk cycle', 'pixel art', 'game', '8 direction'],
  'M2.3': ['two characters', 'multiple characters', 'argument', 'conversation', 'duet', 'overdub', 'fight scene', 'solo'],
  'M2.4': ['cat', 'dog', 'animal', 'creature', 'monster', 'prop', 'photo', 'cutout', 'silhouette', 'wings', 'non humanoid', 'selfie', 'object', 'depth'],
  'M2.5': ['60fps', '60 fps', 'music', 'beat', 'breakcore', 'bpm', 'audio', 'sound', 'foley', 'bullet time', 'rewind', 'drop', 'mp4', 'video'],
  'M3.1': ['sprite', 'sprite sheet', 'pixel', 'pixel art', 'game', 'icon', 'retro'],
  'M3.2': ['face', 'portrait', 'talking', 'talk', 'dialogue', 'vtuber', 'bust', 'lip sync', 'expression'],
  'M3.3': ['60fps', '60 fps', 'cinema', 'cinematic', 'bullet time', 'orbit', 'reel', 'reels', 'shorts', 'trailer', 'music video', 'cutscene', 'shatter', 'glass', 'laser', 'mp4', 'video'],
  'M4.1': ['gate', 'gates', 'verify', 'proof', 'qa', 'ship', 'release', 'production'],
};

/** Padding when an idea names fewer than 3 methods: the default offline path to a receipted asset. */
const DEFAULT_METHOD_IDS = ['M2.2', 'M3.1', 'M0.4'] as const;
const METHOD_BY_ID: ReadonlyMap<string, EngineMethodCard> = new Map(SAKUGRA_ENGINE_METHODS.map((m) => [m.id, m]));

/** Deterministically pick the 3-4 best engine methods for an idea (score, earliest cue, catalog order). */
export function recommendEngineMethods(idea: string): readonly EngineMethodCard[] {
  const norm = normalize(String(idea ?? ''));
  const ids = SAKUGRA_ENGINE_METHODS.map((m, i) => ({ id: m.id, i, s: scoreCues(norm, METHOD_CUES[m.id]) }))
    .filter((r) => r.s[0] > 0)
    .sort((a, b) => b.s[0] - a.s[0] || a.s[1] - b.s[1] || a.i - b.i)
    .map((r) => r.id);
  // live 1-Euro (M2.1) and the offline compiler (M2.2) are alternatives: keep whichever ranked higher
  const live = ids.indexOf('M2.1');
  const offline = ids.indexOf('M2.2');
  if (live >= 0 && offline >= 0) ids.splice(Math.max(live, offline), 1);
  const picked = ids.slice(0, 4);
  for (const d of DEFAULT_METHOD_IDS) {
    if (picked.length >= 3) break;
    if (!picked.includes(d) && !(d === 'M2.2' && picked.includes('M2.1'))) picked.push(d);
  }
  return picked.map((id) => METHOD_BY_ID.get(id)!);
}

export interface CartridgeMatch {
  readonly id: string;
  readonly title: string;
  readonly shortCode: string;
  readonly tier: StyleCartridgeSpec['tier'];
  readonly score: number;
}

export interface CreativePlan {
  readonly idea: string;
  readonly cartridge: StyleCartridgeSpec;
  readonly matched: boolean;
  readonly alternatives: readonly CartridgeMatch[];
  readonly mocapMode: MocapMode;
  readonly rig: { readonly actor: string; readonly notes: string };
  readonly props: readonly string[];
  readonly camera: { readonly mode: CameraMode; readonly framing: string; readonly fps: 60 };
  readonly toolChain: readonly { readonly tool: string; readonly args: Record<string, unknown>; readonly why: string }[];
  readonly summary: string;
  readonly styleChoreography: StyleChoreographyProfile;
  readonly recommendedMethods: readonly EngineMethodCard[];
  readonly restraint: RestraintDecision;
  readonly perceivedEffortDetails: readonly PerceivedEffortDetail[];
  readonly rosterEntry?: CartridgeRosterEntry;
  readonly rosterRouting?: ReturnType<typeof routeCartridgeForIntent>;
  readonly geometryLane?: SubjectRouteDecision;
}

/** Rank all 33 cartridges against an idea (highest score, then earliest cue in the text, then registry index). */
export function rankCartridges(idea: string): CartridgeMatch[] {
  const norm = normalize(idea);
  return STYLE_CARTRIDGES.map((c) => {
    const [score, first] = scoreCues(norm, CARTRIDGE_CUES[c.id] ?? []);
    return { c, score, first };
  })
    .sort((a, b) => b.score - a.score || a.first - b.first || a.c.index - b.c.index)
    .map(({ c, score }) => ({ id: c.id, title: c.title, shortCode: c.shortCode, tier: c.tier, score }));
}

function pickMode(norm: string): MocapMode {
  let best: MocapMode = 'full_body';
  let bestScore = 0;
  for (const mode of ['hand', 'face', 'full_body'] as const) {
    const [s] = scoreCues(norm, MODE_CUES[mode]);
    if (s > bestScore) {
      best = mode;
      bestScore = s;
    }
  }
  return best;
}

const RIG_BY_MODE: Readonly<Record<MocapMode, CreativePlan['rig']>> = {
  hand: { actor: 'HeroHandActor', notes: '16-bone watertight hand rig driven by MediaPipe hand landmarks.' },
  face: { actor: 'PortraitForge', notes: '852-triangle hybrid portrait + 8-frame viseme strip driven by face landmarks.' },
  full_body: { actor: 'CapsuleCharacter', notes: '4-tube superellipse loft character driven by pose landmarks.' },
};

/** `A01`-`F33` short code -> cartridge id (from `shortCode: 'B10 // RISO-2INK'`). */
const CARTRIDGE_ID_BY_CODE: ReadonlyMap<string, string> = new Map(STYLE_CARTRIDGES.map((c) => [c.shortCode.slice(0, 3).toLowerCase(), c.id]));

/**
 * Deterministically plan a natural-language creative idea onto cartridge + rig + props + camera + tool chain.
 * With `history` (an `AntiRepeatHistory`, or `true` for the shared one) an unpinned style/camera rotates past
 * the last 5 `{ cartridgeId, cameraMode }` cuts; explicit cues (`'risograph'`, `'B10'`, `'whip pan'`) still win.
 */
export function planCreativeIdea(
  idea: string,
  opts?: { allowRawOverride?: boolean; history?: AntiRepeatHistory | boolean; intent?: RenderIntentKind },
): CreativePlan {
  const text = String(idea ?? '').trim();
  const norm = normalize(text);
  const ranked = rankCartridges(text);
  const codeId = norm.split(' ').map((w) => CARTRIDGE_ID_BY_CODE.get(w)).find(Boolean);
  const matched = codeId !== undefined || ranked[0].score > 0;
  let cartridge = STYLE_CARTRIDGE_BY_ID[codeId ?? (matched ? ranked[0].id : DEFAULT_CARTRIDGE_ID)];
  const inferredIntent: RenderIntentKind =
    opts?.intent ??
    (scoreCues(norm, ['60fps', '60 fps', 'video', 'reel', 'animation', 'orbit', 'cinema', 'cutscene', 'mp4'])[0] > 0
      ? 'motion_60fps'
      : scoreCues(norm, ['poster', 'still', 'title card', 'cover', 'handbill'])[0] > 0
        ? 'still_poster'
        : scoreCues(norm, ['web', 'hero', 'website', 'ui', 'interactive'])[0] > 0
          ? 'web_hero'
          : 'any');
  const rosterRouting = routeCartridgeForIntent(cartridge.id, inferredIntent, { allowRawOverride: opts?.allowRawOverride });
  if (opts?.intent !== undefined && rosterRouting.rerouted && STYLE_CARTRIDGE_BY_ID[rosterRouting.effectiveId]) {
    cartridge = STYLE_CARTRIDGE_BY_ID[rosterRouting.effectiveId];
  }
  const geometryLane = routeSubjectToGeometryLane(text);
  const mocapMode = pickMode(norm);
  const props = PROP_CUES.filter((p) => scoreCues(norm, p.cues)[0] > 0).map((p) => p.prop);

  let cameraMode: CameraMode = 'STATIC';
  let camFirst = Number.POSITIVE_INFINITY;
  for (const c of CAMERA_CUES) {
    const [s, first] = scoreCues(norm, c.cues);
    if (s > 0 && first < camFirst) {
      cameraMode = c.mode;
      camFirst = first;
    }
  }

  const history = opts?.history === true ? DEFAULT_ANTI_REPEAT_HISTORY : opts?.history || undefined;
  if (history) {
    // Pinned dimensions keep their single value; unpinned ones rotate (cartridge first, then camera).
    const carts = matched ? [cartridge.id] : [DEFAULT_CARTRIDGE_ID, ...ranked.map((r) => r.id).filter((id) => id !== DEFAULT_CARTRIDGE_ID)];
    const cams: readonly CameraMode[] = camFirst < Number.POSITIVE_INFINITY ? [cameraMode] : CINEMA_CAMERA_MODES;
    for (let i = 0; i < carts.length * cams.length; i++) {
      const cut = { cartridgeId: carts[i % carts.length], cameraMode: cams[Math.floor(i / carts.length)] };
      if (!history.has(cut)) {
        cartridge = STYLE_CARTRIDGE_BY_ID[cut.cartridgeId];
        cameraMode = cut.cameraMode;
        break;
      }
    }
    history.push({ cartridgeId: cartridge.id, cameraMode });
  }
  const framing = mocapMode === 'hand' ? 'close_up' : mocapMode === 'face' ? 'medium_close' : 'full_shot';

  const toolChain: CreativePlan['toolChain'] = [
    { tool: 'sakugra_preview_cartridge', args: { cartridgeId: cartridge.id, subject: 'kitsune' }, why: 'Approve the look on the Kitsune-Fude test plate first.' },
    { tool: 'sakugra_direct_human_mocap', args: { idea: text, mode: mocapMode, cartridgeId: cartridge.id }, why: 'Coach the human performer through calibrated takes.' },
    { tool: 'sakugra_cinema_preview_shot', args: { tSec: 0 }, why: `Block the 60fps ${cameraMode} camera move before a full render.` },
    { tool: 'sakugra_verify_provenance', args: {}, why: 'Pin SHA-256 Zero-AI provenance on every exported asset.' },
  ];

  return {
    idea: text,
    cartridge,
    matched,
    alternatives: ranked.slice(1, 4),
    mocapMode,
    rig: RIG_BY_MODE[mocapMode],
    props,
    camera: { mode: cameraMode, framing, fps: 60 },
    toolChain,
    summary:
      `${cartridge.shortCode} ${cartridge.title} + ${RIG_BY_MODE[mocapMode].actor} (${mocapMode} mocap), ` +
      `${cameraMode} camera${props.length ? `, props: ${props.map((p) => p.split(' ')[0]).join(', ')}` : ''}.`,
    styleChoreography: STYLE_CHOREOGRAPHY_PROFILES[cartridge.id],
    recommendedMethods: recommendEngineMethods(text),
    restraint: curateIdeaPlan(text, cartridge.id, ranked, opts),
    perceivedEffortDetails: buildPerceivedEffortDetails(cartridge.id, mocapMode),
    rosterEntry: getCartridgeRosterEntry(cartridge.id),
    rosterRouting,
    geometryLane,
  };
}

export interface MocapCoachingStep {
  readonly step: number;
  readonly phase: 'setup' | 'calibrate' | 'lighting' | 'take' | 'review';
  readonly cue: string;
}

export interface HumanMocapCoachingPlan {
  readonly mode: MocapMode;
  readonly cartridgeId: string;
  readonly idea: string;
  readonly camera: { readonly distanceCm: readonly [number, number]; readonly heightNote: string; readonly framing: string };
  readonly calibration: { readonly palmScale: string; readonly pinchOnRatio: number; readonly pinchOffRatio: number };
  readonly lighting: { readonly checks: readonly string[] };
  readonly countdown: readonly string[];
  readonly smoothing: { readonly filter: '1-euro'; readonly minCutoff: number; readonly beta: number; readonly dCutoff: number };
  readonly steps: readonly MocapCoachingStep[];
  readonly retakeTips: readonly string[];
  readonly script: string;
  readonly styleChoreography: StyleChoreographyProfile;
  readonly recommendedMethods: readonly EngineMethodCard[];
}

const MODE_CAMERA: Readonly<Record<MocapMode, HumanMocapCoachingPlan['camera']>> = {
  hand: { distanceCm: [35, 50], heightNote: 'Lens at chest height, palm facing the lens.', framing: 'Whole hand + wrist inside the inner 80% safe frame.' },
  face: { distanceCm: [45, 70], heightNote: 'Lens at eye level, chin parallel to the floor.', framing: 'Forehead to chin centred, both ears visible.' },
  full_body: { distanceCm: [200, 300], heightNote: 'Lens at hip height, phone landscape.', framing: 'Head to feet with a hand-width margin on every side.' },
};

const MODE_PERFORMANCE: Readonly<Record<MocapMode, readonly string[]>> = {
  hand: ['Open palm flat to the lens for 1 beat (calibration hold).', 'Pinch thumb + index on beat 2 and hold the pinch.', 'Whip the hand across frame and release on beat 4.'],
  face: ['Neutral face for 1 beat (calibration hold).', 'Hit the key expression on beat 2 and hold it a full beat.', 'Relax back to neutral on beat 4 — no head turns past 30 degrees.'],
  full_body: ['T-pose for 1 beat (calibration hold).', 'Anticipate: dip 10cm before the main action on beat 2.', 'Commit to the action and freeze the final pose for 1 beat.'],
};

/** Build a step-by-step Human Performance & Mocap Coaching Script for a planned idea. */
export function buildHumanMocapCoachingPlan(
  opts: { idea?: string; mode?: MocapMode; cartridgeId?: string } = {},
): HumanMocapCoachingPlan {
  const idea = String(opts.idea ?? '').trim();
  const plan = planCreativeIdea(idea);
  const mode: MocapMode = opts.mode === 'hand' || opts.mode === 'face' || opts.mode === 'full_body' ? opts.mode : plan.mocapMode;
  // Legacy aliases (`maritime_1bit_legacy`, `ps1_affine_wobble`) resolve to their canonical id.
  const cartridgeId = (opts.cartridgeId && resolveStyleCartridge(opts.cartridgeId)?.id) || plan.cartridge.id;
  const camera = MODE_CAMERA[mode];
  const smoothing = { filter: '1-euro', minCutoff: 1.4, beta: 0.04, dCutoff: 1 } as const;
  const lightingChecks = [
    'One soft key light in front of you at ~45 degrees; no window directly behind you.',
    'Plain, non-skin-tone background; tracked part must not blend into it.',
    'No motion blur on a fast wave — if the preview smears, add light rather than slowing down.',
  ];
  const countdown = ['3 — settle into the calibration hold', '2 — breathe, eyes on the lens', '1 — action on the next beat', 'ACTION'];

  const steps: MocapCoachingStep[] = [];
  const push = (phase: MocapCoachingStep['phase'], cue: string): void => {
    steps.push({ step: steps.length + 1, phase, cue });
  };
  push('setup', `Place the camera ${camera.distanceCm[0]}-${camera.distanceCm[1]}cm away. ${camera.heightNote}`);
  push('setup', camera.framing);
  push(
    'calibrate',
    mode === 'hand'
      ? 'Hold an open palm still for 1s so palmScale = hypot(wrist - middleMCP) is measured; pinch thresholds scale with it.'
      : mode === 'face'
        ? 'Hold a neutral face for 1s to capture the blendshape rest baseline.'
        : 'Hold a T-pose for 1s to capture limb lengths and the hip origin.',
  );
  for (const check of lightingChecks) push('lighting', check);
  for (const cue of countdown) push('take', cue);
  for (const beat of MODE_PERFORMANCE[mode]) push('take', beat);
  push('review', `Scrub the take through ${cartridgeId}; keep it if the key pose reads in a single frame.`);

  const retakeTips = [
    'Jittery landmarks: add light first, then lower 1-Euro beta (0.04 -> 0.02) before touching minCutoff.',
    'Laggy fast moves: raise beta (0.04 -> 0.08); keep minCutoff at 1.4.',
    mode === 'hand' ? 'Pinch flickers: keep the palm square to the lens so palmScale stays stable.' : 'Pose pops: keep the tracked part fully inside the safe frame for the whole take.',
    'Exaggerate 20% — cartoon anticipation and hold filters read better than realism.',
  ];

  const styleChoreography = STYLE_CHOREOGRAPHY_PROFILES[cartridgeId];
  const script = [
    `SAKUGRA Mocap Coach — ${mode} take for ${cartridgeId}${idea ? ` ("${idea}")` : ''}`,
    ...steps.map((s) => `${s.step}. [${s.phase}] ${s.cue}`),
    `Style choreography (${cartridgeId}):`,
    `- Framing: ${styleChoreography.cameraFraming}`,
    `- Calibration: ${styleChoreography.calibrationPose}`,
    `- Rhythm: ${styleChoreography.speedRhythmRule}`,
    `- Body angle: ${styleChoreography.criticalBodyAngleRule}`,
    `- Rig: ${styleChoreography.rigPairing}`,
    `Smoothing: 1-Euro minCutoff=${smoothing.minCutoff} beta=${smoothing.beta} dCutoff=${smoothing.dCutoff}`,
    'Retake tips:',
    ...retakeTips.map((t) => `- ${t}`),
  ].join('\n');

  return {
    mode,
    cartridgeId,
    idea,
    camera,
    // Coaching defaults (pinch distance / palmScale hysteresis), not engine constants.
    calibration: { palmScale: 'hypot(wrist - middleMCP)', pinchOnRatio: 0.28, pinchOffRatio: 0.38 },
    lighting: { checks: lightingChecks },
    countdown,
    smoothing,
    steps,
    retakeTips,
    script,
    styleChoreography,
    recommendedMethods: plan.recommendedMethods,
  };
}
