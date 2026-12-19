/**
 * Sakugra v4.1 Flagship 60-Second Short Film Direction & Sequencer Document
 * ("ZERO AI PIXELS / TEACH AI TO DRAW", `flagshipZeroAiFilm.ts`).
 *
 * 60.0 s (3600 frames @ 60 fps), 12 tightly paced shots across 4 acts, 120 BPM (120 beats / 30 bars),
 * 1920x1080 16:9 master + 1080x1920 9:16 smart safe-zone vertical cutdown, all 5 render backends,
 * 80/20 Vault Pull Sheet (`>= 80%` staged), S0-S5 Sound Law, C2-smooth camera arcs & settle holds.
 */
import { buildAssetPullSheet, type AssetPullSheet, type AssetPullSpec } from '@sakugra/asset-vault';
import {
  CINEMA_SEQUENCE_SCHEMA_VERSION,
  VIDEO_FPS,
  computeCinemaBeatGridFrames,
  type CinemaAudioBridge,
  type CinemaAudioHitMarker,
  type CinemaAudioNote,
  type CinemaAudioStemTrack,
  type CinemaCameraKeyframe,
  type CinemaPullSheetNeed,
  type CinemaSequenceDoc,
  type CinemaSequenceShot,
  type CinemaSignalCouplingRule,
  type Vec3,
} from '@sakugra/contracts';
import {
  SHOT_01_BLENDER_RECIPE,
  SHOT_02_SOBEL_ARCS_EVAL_SCRIPT,
  SHOT_08_CHROME_ARMILLARY_EVAL_SCRIPT,
  SHOT_11_BLENDER_RECIPE,
  buildShot01ClayFallbackScene,
  buildShot03PrismHookScene,
  buildShot04TotemBeatScene,
  buildShot05ZineSpecimenScene,
  buildShot06SdfAssetRef,
  buildShot06SfumatoSdfScene,
  buildShot09NoirCoilScene,
  buildShot10ClimaxPeelScene,
  buildShot11BlenderFallbackScene,
  buildShot12SealPlateScene,
} from './flagshipZeroAiAssets.ts';

export interface FlagshipZeroAiSequenceOptions {
  readonly width?: number;
  readonly height?: number;
  readonly seed?: number;
}

/**
 * 80/20 Premade Asset Vault Pull Sheet for the 60s Flagship Film:
 * 16 verified vault `provides` capabilities + 2 declared bespoke hero assets (`88.89%` vault staged).
 */
export const FLAGSHIP_ZERO_AI_PULL_SHEET_SPECS = [
  { need: 'rig:shinobi' },
  { need: 'clip:iaijutsu_unsheathe_slash' },
  { need: 'cloth:verlet' },
  { need: 'weapon:katana' },
  { need: 'prop:armillary_sphere' },
  { need: 'prop:founder_atelier_bust' },
  { need: 'arch:keystone_arch' },
  { need: 'arch:stepped_plinth' },
  { need: 'stamp:seal' },
  { need: 'impact:sub_drop' },
  { need: 'foley:landing_thump' },
  { need: 'foley:brush_swatter' },
  { need: 'foley:pen_scratch' },
  { need: 'ir:stone_room' },
  { need: 'instrument:felt_piano' },
  { need: 'wavetable:chrome_glass' },
  { need: 'hero:zero_ai_prism_monument', bespoke: true },
  { need: 'hero:flagship_eval_motion_scripts', bespoke: true },
] as const satisfies readonly (CinemaPullSheetNeed & AssetPullSpec)[];

/** Convert `CinemaPullSheetNeed[]` into `@sakugra/asset-vault` `AssetPullSpec[]` and verify 80/20 compliance. */
export function verifyFlagshipPullSheet(
  specs: readonly CinemaPullSheetNeed[] = FLAGSHIP_ZERO_AI_PULL_SHEET_SPECS,
): AssetPullSheet {
  const mapped: AssetPullSpec[] = specs.map((s) => ({
    need: s.need,
    ...(s.bespoke ? { bespoke: true } : {}),
    ...(s.substitute ? { substitute: { assetId: s.substitute, pitchCents: s.pitchCents } } : {}),
  }));
  return buildAssetPullSheet(mapped);
}

const kf = (frame: number, pos: Vec3, target: Vec3, fovDeg: number): CinemaCameraKeyframe => ({
  frame, pos, target, fovDeg, ease: 'c2_spline',
});

const chord = (midis: readonly number[], startBeat: number, durationBeats: number, velocity: number): CinemaAudioNote[] =>
  midis.map((midi) => ({ midi, startBeat, durationBeats, velocity }));

function buildAct1FeltPianoNotes(): CinemaAudioNote[] {
  const prog: readonly [number, readonly number[]][] = [
    [0, [50, 57, 64, 65]], [8, [46, 53, 62, 65]], [16, [43, 50, 58, 62]], [24, [45, 52, 57, 62]],
  ];
  const out: CinemaAudioNote[] = [];
  for (const [b, t] of prog) {
    out.push(
      { midi: t[0], startBeat: b, durationBeats: 3.5, velocity: 0.62 },
      { midi: t[1], startBeat: b + 1, durationBeats: 2.5, velocity: 0.56 },
      { midi: t[2], startBeat: b + 2, durationBeats: 2.0, velocity: 0.64 },
      { midi: t[3], startBeat: b + 3, durationBeats: 3.5, velocity: 0.58 },
      { midi: t[1] + 12, startBeat: b + 5.5, durationBeats: 2.0, velocity: 0.5 },
    );
  }
  return out;
}

function buildAct2BassOstinatoNotes(): CinemaAudioNote[] {
  const roots = [38, 38, 41, 43, 38, 36, 34, 33, 38, 41, 43, 45];
  const out: CinemaAudioNote[] = [];
  for (let i = 0; i < roots.length; i++) {
    const s = 30 + i * 4;
    if (s >= 76) break;
    const r = roots[i];
    out.push(
      { midi: r, startBeat: s, durationBeats: 0.85, velocity: 0.78 },
      { midi: r, startBeat: s + 1.5, durationBeats: 0.65, velocity: 0.64 },
      { midi: r + 7, startBeat: s + 2.5, durationBeats: 0.7, velocity: 0.7 },
    );
    if (s + 3.5 < 76) out.push({ midi: r + 12, startBeat: s + 3.5, durationBeats: 0.45, velocity: 0.62 });
  }
  return out;
}

function buildFlagshipAudioStems(): readonly CinemaAudioStemTrack[] {
  const bells: readonly [number, number][] = [
    [32, 74], [35, 81], [38, 77], [42, 79], [46, 81], [50, 86],
    [54, 84], [58, 81], [62, 79], [66, 81], [70, 84], [73, 86],
  ];
  return [
    { id: 'stem_act1_felt_piano', kind: 'soundfont_midi', vaultAssetId: 'music.patches.felt_piano', program: 0, channel: 0, gainDb: -7, pan: -0.1, startFrame: 0, endFrame: 960, notes: buildAct1FeltPianoNotes() },
    { id: 'stem_act1_cello_pedal', kind: 'soundfont_midi', program: 42, channel: 1, gainDb: -9, pan: 0.14, startFrame: 60, endFrame: 900, notes: [
      { midi: 38, startBeat: 2, durationBeats: 6, velocity: 0.58 }, { midi: 34, startBeat: 8, durationBeats: 7.5, velocity: 0.55 },
      { midi: 43, startBeat: 16, durationBeats: 7.5, velocity: 0.6 }, { midi: 45, startBeat: 24, durationBeats: 5.5, velocity: 0.66 },
    ] },
    { id: 'stem_act2_warm_bass', kind: 'synth_score', vaultAssetId: 'music.patches.warm_bass', ostinato: true, gainDb: -6, pan: 0, startFrame: 900, endFrame: 2280, notes: buildAct2BassOstinatoNotes() },
    { id: 'stem_act2_glass_bells', kind: 'synth_score', vaultAssetId: 'music.patches.glass_bell', gainDb: -10, pan: 0.28, startFrame: 960, endFrame: 2220, notes: bells.map(([startBeat, midi]) => ({ midi, startBeat, durationBeats: 1.75, velocity: 0.54 })) },
    { id: 'stem_act2_chrome_pad', kind: 'synth_score', vaultAssetId: 'music.wavetables.flagship_banks', gainDb: -11, pan: -0.22, startFrame: 1380, endFrame: 2280, notes: [
      ...chord([50, 57, 62, 69], 46, 7.5, 0.52), ...chord([48, 55, 60, 67], 54, 7.5, 0.58),
      ...chord([46, 53, 58, 65], 62, 7.5, 0.64), ...chord([45, 52, 57, 64], 70, 5.5, 0.72),
    ] },
    // Climax orchestral strings enter 200ms (12 frames) after frame 2400 impact per Sound Law S2
    { id: 'stem_act3_climax_brass_strings', kind: 'soundfont_midi', program: 48, channel: 2, gainDb: -4, pan: 0, startFrame: 2412, endFrame: 3120, notes: [
      ...chord([50, 57, 62, 65, 74], 80.4, 7.4, 0.92), ...chord([53, 60, 65, 69, 77], 88, 7.6, 0.88),
      ...chord([55, 62, 67, 70, 79], 96, 3.8, 0.86), ...chord([57, 64, 69, 72, 81], 100, 3.8, 0.84),
    ] },
    { id: 'stem_act3_climax_sub_bass', kind: 'synth_score', vaultAssetId: 'music.patches.warm_bass', gainDb: -5, pan: 0, startFrame: 2400, endFrame: 3119, notes: [
      { midi: 38, startBeat: 80, durationBeats: 7.5, velocity: 0.95 }, { midi: 41, startBeat: 88, durationBeats: 7.5, velocity: 0.88 },
      { midi: 43, startBeat: 96, durationBeats: 3.8, velocity: 0.85 }, { midi: 45, startBeat: 100, durationBeats: 3.8, velocity: 0.82 },
    ] },
    { id: 'stem_outro_felt_resolution', kind: 'soundfont_midi', vaultAssetId: 'music.patches.felt_piano', program: 0, channel: 0, gainDb: -8, pan: 0, startFrame: 3120, endFrame: 3570, notes: [
      ...chord([50, 57, 64, 65], 104, 4.0, 0.62), ...chord([43, 50, 57, 62], 108, 4.0, 0.56), ...chord([50, 57, 64, 66], 112, 7.0, 0.64),
    ] },
    { id: 'stem_foley_pen_etch', kind: 'vault_foley', vaultAssetId: 'audio.foley.pen_scratch', gainDb: -10, pan: -0.24, startFrame: 24, endFrame: 880 },
    { id: 'stem_foley_brush_sweeps', kind: 'vault_foley', vaultAssetId: 'audio.foley.brush_swatter', gainDb: -7, pan: 0.18, startFrame: 294, endFrame: 2390 },
    { id: 'stem_foley_press_impacts', kind: 'vault_foley', vaultAssetId: 'audio.foley.landing_thump', gainDb: -4, pan: 0, startFrame: 894, endFrame: 3180 },
    { id: 'stem_room_stone_chamber', kind: 'room_bed', vaultAssetId: 'audio.ir.small_stone_chamber', gainDb: -22, pan: 0, startFrame: 0, endFrame: 3599 },
  ];
}

function buildFlagshipHitMarkers(): readonly CinemaAudioHitMarker[] {
  return [
    { id: 'hm_act1_clay_reveal', frame: 0, kind: 'print_thunk', cueRef: 'audio.foley.pen_scratch', gainDb: -6, communicates: 'burin touches warm stone to establish handmade craft from frame zero' },
    { id: 'hm_shot02_aov_peel', frame: 300, kind: 'rig_peel_low', durationFrames: 18, cueRef: 'audio.foley.brush_swatter', gainDb: -7, communicates: 'clay surface peels horizontally to reveal live edge-directed math arcs' },
    { id: 'hm_shot03_ascii_lock', frame: 600, kind: 'style_swap_kick', durationFrames: 8, cueRef: 'audio.foley.pen_scratch', gainDb: -5, communicates: 'glyph lattice locks onto crisp editorial manifesto typography' },
    { id: 'hm_act2_riser', frame: 840, kind: 'riser', durationFrames: 54, riserMs: 900, cueRef: 'audio.foley.brush_swatter', gainDb: -5, communicates: 'breath gathers as drafting theory crosses into live kinetic motion' },
    { id: 'hm_act2_entry_impact', frame: 900, kind: 'hero_impact', vacuumMs: 100, bloomMs: 1800, cueRef: 'audio.foley.landing_thump', gainDb: -3, communicates: 'weighted mechanical downbeat launches the Act II rhythmic showcase' },
    { id: 'hm_shot05_zine_flash', frame: 1140, kind: 'print_thunk', durationFrames: 4, cueRef: 'audio.foley.landing_thump', gainDb: -4, communicates: 'letterpress platen stamps the zero-diffusion-weights proof onto rag' },
    { id: 'hm_shot06_sfumato_morph', frame: 1380, kind: 'l_cut_bridge', durationFrames: 14, cueRef: 'audio.foley.brush_swatter', gainDb: -6, communicates: 'paper grain dissolves smoothly into luminous 60 fps sfumato depth' },
    { id: 'hm_shot07_shinobi_whip', frame: 1680, kind: 'style_swap_kick', durationFrames: 8, cueRef: 'audio.foley.brush_swatter', gainDb: -4, communicates: 'drawn katana whips Verlet cloth and torchlight around the sentinel' },
    { id: 'hm_shot08_chrome_morph', frame: 1980, kind: 'j_cut_prelap', durationFrames: 14, cueRef: 'audio.foley.brush_swatter', gainDb: -6, communicates: 'chrome armillary accelerates to coil energy into the Act III drop' },
    { id: 'hm_shot09_noir_flash', frame: 2280, kind: 'style_swap_kick', durationFrames: 3, cueRef: 'audio.foley.landing_thump', gainDb: -5, communicates: 'world strips to wet obsidian so every nerve locks onto the apex' },
    { id: 'hm_climax_riser', frame: 2307, kind: 'riser', durationFrames: 84, riserMs: 1400, cueRef: 'audio.foley.brush_swatter', gainDb: -2, communicates: '1.4s harmonic surge narrows to mono center right before silence' },
    { id: 'hm_climax_vacuum', frame: 2391, kind: 'silence_vacuum', durationFrames: 9, vacuumMs: 150, communicates: '150 ms total silence freezes the converging monolith at peak tension' },
    { id: 'hm_climax_drop', frame: 2400, kind: 'hero_impact', vacuumMs: 150, bloomMs: 2800, cueRef: 'audio.impacts.sub_drop_85_30', gainDb: 0, communicates: 'four-layer mechanical climax breaks open into live 4-pass AOV proof' },
    { id: 'hm_shot11_blender_morph', frame: 2760, kind: 'rig_peel_low', durationFrames: 14, cueRef: 'audio.foley.brush_swatter', gainDb: -5, communicates: 'proof glides across three geometry angles confirming clay to styled craft' },
    { id: 'hm_outro_seal_press', frame: 3120, kind: 'hero_impact', vacuumMs: 110, bloomMs: 2200, cueRef: 'audio.foley.landing_thump', gainDb: -3, communicates: 'copperplate colophon seal stamps final SHA-256 authority onto warm rag' },
  ];
}

function buildFlagshipAudioBridges(): readonly CinemaAudioBridge[] {
  return [
    { shotId: 'shot_04_totem_beat', kind: 'l_cut', offsetFrames: 18, crossfadeFrames: 8, stemRef: 'stem_act1_felt_piano' },
    { shotId: 'shot_06_sfumato_sdf', kind: 'j_cut', offsetFrames: 20, crossfadeFrames: 10, stemRef: 'stem_act2_chrome_pad' },
    { shotId: 'shot_08_chrome_armillary', kind: 'j_cut', offsetFrames: 15, crossfadeFrames: 8, stemRef: 'stem_act2_glass_bells' },
    { shotId: 'shot_12_provenance_seal', kind: 'l_cut', offsetFrames: 24, crossfadeFrames: 12, stemRef: 'stem_act3_climax_brass_strings' },
  ];
}

function buildFlagshipSignalCoupling(): readonly CinemaSignalCouplingRule[] {
  return [
    { id: 'sc_sub_rim_light', source: 'sub_bass', target: 'rim_light', gain: 0.32, bias: 0.04, threshold: 0.12, shotIds: ['shot_04_totem_beat', 'shot_06_sfumato_sdf', 'shot_07_shinobi_cloth', 'shot_10_climax_peel'] },
    { id: 'sc_transient_camera_impulse', source: 'transient', target: 'camera_impulse', gain: 0.18, threshold: 0.25, shotIds: ['shot_04_totem_beat', 'shot_07_shinobi_cloth', 'shot_08_chrome_armillary', 'shot_10_climax_peel'] },
    { id: 'sc_rms_halftone_energy', source: 'rms', target: 'halftone_energy', gain: 0.22, bias: 0.05, shotIds: ['shot_01_clay_cold_open', 'shot_05_zine_specimen', 'shot_09_noir_coil'] },
    { id: 'sc_beat_phase_bloom', source: 'beat_phase', target: 'bloom', gain: 0.26, bias: 0.02, shotIds: ['shot_06_sfumato_sdf', 'shot_08_chrome_armillary', 'shot_10_climax_peel', 'shot_11_blender_showcase'] },
  ];
}

function buildFlagshipShots(width: number, height: number, seed: number): readonly CinemaSequenceShot[] {
  return [
    // ACT I (0s..15s, frames 0..899)
    {
      id: 'shot_01_clay_cold_open', label: 'Blender 5.3 Clay Cold Open', act: 'Act I', fromFrame: 0, toFrame: 299,
      source: { backend: 'blender_aov', engine: 'BLENDER_EEVEE', pythonRecipe: SHOT_01_BLENDER_RECIPE, showClayBreakdown: true, claySplitFrac: 0.42, fallbackScene: buildShot01ClayFallbackScene(width, height, seed + 1) as unknown as Record<string, unknown> },
      cartridgeId: 'B06', accentCartridgeIds: ['C15'], motionProfile: 'cinema_60fps', detail: 68, grit: 16,
      camera: { settleHoldFrames: 8, keyframes: [kf(0, [-1.8, 1.9, 5.5], [0, 1.12, 0], 40), kf(145, [0.1, 1.72, 4.95], [0, 1.16, 0], 38), kf(291, [1.35, 1.6, 4.65], [0, 1.18, 0], 37)] },
      transition: { kind: 'HARD_CUT' }, verticalPanX: 0, takeB: { cartridgeId: 'B09', detail: 72, grit: 12 },
    },
    {
      id: 'shot_02_sobel_arcs', label: 'Sobel ASCII Wireframe Orbit', act: 'Act I', fromFrame: 300, toFrame: 599,
      source: { backend: 'eval_script', code: SHOT_02_SOBEL_ARCS_EVAL_SCRIPT, seed: seed + 2 },
      cartridgeId: 'C11', motionProfile: 'web_ui', detail: 68, grit: 12,
      camera: { settleHoldFrames: 6, keyframes: [kf(0, [-2.4, 1.75, 5.4], [0, 1.2, 0], 42), kf(150, [0.2, 2.02, 4.85], [0, 1.22, 0], 40), kf(293, [2.1, 1.35, 5.1], [0, 1.2, 0], 39)] },
      transition: { kind: 'AOV_PEEL', durationFrames: 18, wipeAxis: 'x' }, verticalPanX: 0,
    },
    {
      id: 'shot_03_prism_hook', label: 'Teach AI to Draw Manifesto', act: 'Act I', fromFrame: 600, toFrame: 899,
      source: { backend: 'unified_scene', scene: buildShot03PrismHookScene(width, height, seed + 3) as unknown as Record<string, unknown>, syncCameraTrack: true },
      cartridgeId: 'F31', accentCartridgeIds: ['C15'], motionProfile: 'cinema_60fps', heroReveal: true, detail: 70, grit: 10,
      camera: { settleHoldFrames: 8, overshootPct: 0.04, keyframes: [kf(0, [-1.55, 1.7, 6.15], [0, 1.05, 0], 39), kf(140, [0.15, 1.52, 5.65], [0, 1.06, 0], 38), kf(291, [0.95, 1.38, 5.4], [0, 1.08, 0], 37)] },
      transition: { kind: 'ASCII_LOCK', durationFrames: 8 }, verticalPanX: 0, takeB: { cartridgeId: 'B06', detail: 72, grit: 14 },
    },

    // ACT II (15s..38s, frames 900..2279)
    {
      id: 'shot_04_totem_beat', label: 'Beat-Locked Cutout Totem', act: 'Act II', fromFrame: 900, toFrame: 1139,
      source: { backend: 'unified_scene', scene: buildShot04TotemBeatScene(width, height, seed + 4) as unknown as Record<string, unknown>, syncCameraTrack: true },
      cartridgeId: 'F31', accentCartridgeIds: ['E21'], motionProfile: 'cinema_60fps', detail: 72, grit: 14,
      camera: { settleHoldFrames: 6, keyframes: [kf(0, [1.65, 1.82, 6.15], [0, 1.08, 0], 39), kf(116, [0.25, 1.98, 5.65], [0, 1.1, 0], 38), kf(233, [-1.35, 1.58, 5.45], [0, 1.1, 0], 38)] },
      transition: { kind: 'WHIP_BLUR', durationFrames: 8 }, verticalPanX: 0.02,
    },
    {
      id: 'shot_05_zine_specimen', label: 'Zero Diffusion Weights Specimen', act: 'Act II', fromFrame: 1140, toFrame: 1379,
      source: {
        backend: 'proof_plate', mode: 'copperplate_card', title: '0 DIFFUSION WEIGHTS', subtitle: '33 DETERMINISTIC CARTRIDGES', badgeText: 'ZERO AI PIXELS',
        lines: ['BIT-EXACT SHA-256 PROVENANCE', 'C2 CURVED ARCS // 60 FPS CLOCK', 'LOCAL GPU // ZERO CLOUD WEIGHTS'],
        footerText: 'PLATE 05 // A04 VERMILION INK SPECIMEN',
        inlineScene: buildShot05ZineSpecimenScene(width, height, seed + 5) as unknown as Record<string, unknown>,
      },
      cartridgeId: 'A04', motionProfile: 'stepped_card', heroReveal: true, detail: 74, grit: 18,
      camera: { settleHoldFrames: 6, keyframes: [kf(0, [-0.45, 1.15, 5.2], [0, 0.95, 0], 40), kf(118, [0.18, 1.08, 4.95], [0, 0.95, 0], 39), kf(233, [0.0, 1.05, 4.8], [0, 0.95, 0], 38)] },
      transition: { kind: 'FLASH_CUT', durationFrames: 4 }, verticalPanX: 0,
    },
    {
      id: 'shot_06_sfumato_sdf', label: 'Sfumato Archway & SDF Monolith', act: 'Act II', fromFrame: 1380, toFrame: 1679,
      source: { backend: 'unified_scene', scene: buildShot06SfumatoSdfScene(width, height, seed + 6) as unknown as Record<string, unknown>, assets: [buildShot06SdfAssetRef()], syncCameraTrack: true },
      cartridgeId: 'E23', accentCartridgeIds: ['F29', 'A05'], motionProfile: 'cinema_60fps', heroReveal: true, detail: 76, grit: 10,
      camera: { settleHoldFrames: 6, overshootPct: 0.05, keyframes: [kf(0, [-2.25, 1.56, 6.85], [0, 1.12, 0], 41), kf(146, [-0.35, 1.78, 6.1], [0, 1.15, 0], 40), kf(293, [1.4, 1.48, 5.65], [0, 1.12, 0], 39)] },
      transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 14 }, verticalPanX: -0.02, takeB: { cartridgeId: 'D16', detail: 78, grit: 10, environmentMode: 'wet_night' },
    },
    {
      id: 'shot_07_shinobi_cloth', label: 'Rig & Verlet Cloth Unsheathe', act: 'Act II', fromFrame: 1680, toFrame: 1979,
      source: {
        backend: 'rig_cloth', rigPreset: 'shadow_shinobi', clipId: 'iaijutsu_unsheathe_slash', clothPreset: 'scarf_obi',
        windVec: [2.5, 0.45, -0.35], weaponId: 'weapon:katana', turntableDegPerSec: 22, backgroundHex: '#05070E', propAssetIds: ['visual.architecture.stepped_plinth'],
      },
      cartridgeId: 'E25', motionProfile: 'cinema_60fps', detail: 74, grit: 14, environmentMode: 'raking_torch',
      camera: { settleHoldFrames: 6, keyframes: [kf(0, [-1.9, 1.32, 3.95], [0, 0.98, 0], 39), kf(148, [0.14, 1.14, 3.45], [0, 0.98, 0], 38), kf(293, [1.65, 1.26, 3.6], [0, 0.98, 0], 38)] },
      transition: { kind: 'WHIP_BLUR', durationFrames: 8 }, verticalPanX: 0.04,
    },
    {
      id: 'shot_08_chrome_armillary', label: 'Liquid Chrome Planetary Coil', act: 'Act II', fromFrame: 1980, toFrame: 2279,
      source: { backend: 'eval_script', code: SHOT_08_CHROME_ARMILLARY_EVAL_SCRIPT, seed: seed + 8 },
      cartridgeId: 'A01', accentCartridgeIds: ['F32'], motionProfile: 'cinema_60fps', detail: 72, grit: 12,
      camera: { settleHoldFrames: 6, keyframes: [kf(0, [2.1, 1.48, 5.2], [0, 1.15, 0], 40), kf(146, [0.4, 1.82, 4.75], [0, 1.16, 0], 39), kf(293, [-0.35, 1.26, 4.2], [0, 1.15, 0], 37.5)] },
      transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 14 }, verticalPanX: 0,
    },

    // ACT III CLIMAX (38s..52s, frames 2280..3119)
    {
      id: 'shot_09_noir_coil', label: 'Noir Pre-Vacuum Tension Coil', act: 'Act III', fromFrame: 2280, toFrame: 2399,
      source: { backend: 'unified_scene', scene: buildShot09NoirCoilScene(width, height, seed + 9) as unknown as Record<string, unknown>, syncCameraTrack: true },
      cartridgeId: 'D16', motionProfile: 'cinema_60fps', detail: 80, grit: 16, environmentMode: 'wet_night',
      camera: { settleHoldFrames: 9, keyframes: [kf(0, [0.95, 1.35, 5.4], [0, 1.15, 0], 41), kf(55, [0.22, 1.24, 4.5], [0, 1.16, 0], 39), kf(110, [0.0, 1.18, 3.9], [0, 1.18, 0], 36)] },
      transition: { kind: 'NEGATIVE_FLASH', durationFrames: 3 }, verticalPanX: 0,
    },
    {
      id: 'shot_10_climax_peel', label: 'Climax 4-Pass AOV Breakdown', act: 'Act III', fromFrame: 2400, toFrame: 2759,
      source: {
        backend: 'proof_plate', mode: 'aov_4pass_peel', title: 'FOUR DETERMINISTIC PASSES', subtitle: 'BASE TONE / NORMALS / SHADOW / PRINT',
        badgeText: 'CLIMAX PROOF // F2400', peelDirection: 'rig_to_styled', peelAxis: 'x',
        inlineScene: buildShot10ClimaxPeelScene(width, height, seed + 10) as unknown as Record<string, unknown>,
      },
      cartridgeId: 'E23', accentCartridgeIds: ['D19'], motionProfile: 'cinema_60fps', heroReveal: true, detail: 78, grit: 10,
      camera: { settleHoldFrames: 8, overshootPct: 0.04, keyframes: [kf(0, [-2.1, 1.5, 6.2], [0, 1.15, 0], 40), kf(175, [0.0, 1.76, 5.6], [0, 1.16, 0], 39), kf(351, [1.5, 1.46, 5.3], [0, 1.14, 0], 38)] },
      transition: { kind: 'AOV_PEEL', durationFrames: 18, wipeAxis: 'x' }, verticalPanX: 0,
    },
    {
      id: 'shot_11_blender_showcase', label: 'Three-Angle Blender Clay Proof', act: 'Act III', fromFrame: 2760, toFrame: 3119,
      source: { backend: 'blender_aov', engine: 'BLENDER_EEVEE', pythonRecipe: SHOT_11_BLENDER_RECIPE, showClayBreakdown: true, claySplitFrac: 0.38, fallbackScene: buildShot11BlenderFallbackScene(width, height, seed + 11) as unknown as Record<string, unknown> },
      cartridgeId: 'E23', motionProfile: 'cinema_60fps', heroReveal: true, detail: 76, grit: 10,
      camera: { settleHoldFrames: 8, keyframes: [kf(0, [-2.5, 1.85, 6.35], [0, 1.15, 0], 39), kf(118, [0.0, 2.15, 6.15], [0, 1.18, 0], 39), kf(236, [2.1, 1.56, 5.85], [0, 1.16, 0], 39), kf(351, [0.42, 1.62, 5.75], [0, 1.15, 0], 38)] },
      transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 14 }, verticalPanX: 0, takeB: { cartridgeId: 'B09', detail: 74, grit: 10 },
    },

    // OUTRO (52s..60s, frames 3120..3599)
    {
      id: 'shot_12_provenance_seal', label: 'Copperplate F03 Provenance Seal', act: 'Outro', fromFrame: 3120, toFrame: 3599,
      source: {
        backend: 'proof_plate', mode: 'provenance_plate', title: 'SAKUGRA', subtitle: '0 AI PIXELS / SAKUGRA.COM', badgeText: 'GNU GPLV3 + ATELIER',
        lines: ['DETERMINISTIC 60 FPS CINEMA ENGINE', 'SHA-256 RECEIPT + C2PA CONTENT CREDENTIALS', '33 STYLE CARTRIDGES // 80/20 ASSET VAULT'],
        footerText: 'SAME INPUTS. SAME SEED. IDENTICAL PIXELS.', showSeal: true, showSha256: true, showC2pa: true,
        inlineScene: buildShot12SealPlateScene(width, height, seed + 12) as unknown as Record<string, unknown>,
      },
      cartridgeId: 'B10', motionProfile: 'proof_still', heroReveal: true, detail: 66, grit: 14,
      camera: { settleHoldFrames: 24, keyframes: [kf(0, [-0.22, 0.88, 5.45], [0, 0.8, 0], 39), kf(220, [0.08, 0.82, 5.28], [0, 0.8, 0], 38.5), kf(455, [0.0, 0.8, 5.2], [0, 0.8, 0], 38)] },
      transition: { kind: 'FLASH_CUT', durationFrames: 4 }, verticalPanX: 0,
    },
  ];
}

/**
 * Construct the deterministic 60.0s (3600 frames @ 60fps, 12 shots, 120 BPM)
 * Flagship Launch Short Film `CinemaSequenceDoc` ("ZERO AI PIXELS / TEACH AI TO DRAW").
 */
export function buildFlagshipZeroAiSequence(opts: FlagshipZeroAiSequenceOptions = {}): CinemaSequenceDoc {
  const width = Math.max(64, Math.round((opts.width ?? 1920) / 2) * 2);
  const height = Math.max(64, Math.round((opts.height ?? 1080) / 2) * 2);
  const seed = opts.seed ?? 4100;
  const durationFrames = 3600;
  const bpm = 120;
  const climaxDropFrame = 2400;
  const grid = computeCinemaBeatGridFrames(bpm, durationFrames, 4, 0);
  const aspect: CinemaSequenceDoc['aspect'] = width === height ? '1:1' : width < height ? '9:16' : '16:9';

  return {
    schema_version: CINEMA_SEQUENCE_SCHEMA_VERSION,
    id: 'flagship_zero_ai_60s',
    slug: 'zero-ai-pixels-teach-ai-to-draw',
    title: 'ZERO AI PIXELS / TEACH AI TO DRAW',
    seed,
    fps: VIDEO_FPS,
    width,
    height,
    durationFrames,
    aspect,
    verticalCutdown: {
      enabled: true,
      width: 1080,
      height: 1920,
      safeZoneMarginFrac: 0.08,
      perShotPanX: {
        shot_01_clay_cold_open: 0, shot_02_sobel_arcs: 0, shot_03_prism_hook: 0, shot_04_totem_beat: 0.02,
        shot_05_zine_specimen: 0, shot_06_sfumato_sdf: -0.02, shot_07_shinobi_cloth: 0.04, shot_08_chrome_armillary: 0,
        shot_09_noir_coil: 0, shot_10_climax_peel: 0, shot_11_blender_showcase: 0, shot_12_provenance_seal: 0,
      },
    },
    soundBrief: {
      emotionalArc: 'cold math ignites into engraved living cinema',
      heroSounds: [
        { name: 'Climax Sub Drop', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'strictly-mono 85 to 30 Hz sub drop anchoring the frame 2400 Act III climax' },
        { name: 'Press Platen Thump', vaultAssetId: 'audio.foley.landing_thump', role: 'dry physical body layer grounding editorial plate drops and seal lock' },
        { name: 'Burin Brush Swish', vaultAssetId: 'audio.foley.brush_swatter', role: 'tactile sweeping transition accent and 1.4s pre-vacuum tension riser' },
      ],
      climaxDropFrame,
      sonicCartridgeId: 'S-D1',
      accentSonicCartridgeId: 'S-B1',
      gate9Profile: 'cinematic_impact',
      pullSheetSpecs: FLAGSHIP_ZERO_AI_PULL_SHEET_SPECS,
    },
    beatGrid: { bpm, timeSigNumerator: 4, timeSigDenominator: 4, offsetFrames: 0, climaxDropFrame, beatFrames: grid.beatFrames, barFrames: grid.barFrames },
    shots: buildFlagshipShots(width, height, seed),
    audioStems: buildFlagshipAudioStems(),
    hitMarkers: buildFlagshipHitMarkers(),
    audioBridges: buildFlagshipAudioBridges(),
    signalCoupling: buildFlagshipSignalCoupling(),
  };
}
