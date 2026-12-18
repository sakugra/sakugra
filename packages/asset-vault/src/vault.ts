/**
 * Vault governance (Rule Set II, docs/SAKUGRA_SOUND_AND_ASSET_LAW.md): the catalog of promoted
 * assets, capability queries, and the Pull-Sheet First 80/20 check. Browser-clean; disk integrity
 * (`verifyVaultIntegrity`) lives in `@sakugra/asset-vault/node`.
 */
import { STATE_IDS } from './p2/stateTypes.ts';
import { GODOT_CARTRIDGE_PORTS } from './p3/index.ts';

export type VaultDomain = 'audio' | 'music' | 'visual';
export type VaultCategory =
  | 'foley' | 'sweeps' | 'impacts' | 'ambience' | 'ir'
  | 'patches' | 'wavetables' | 'kits' | 'stems'
  | 'rigs' | 'props' | 'architecture' | 'environments' | 'vfx';

export const VAULT_TAXONOMY: Readonly<Record<VaultDomain, readonly VaultCategory[]>> = {
  audio: ['foley', 'sweeps', 'impacts', 'ambience', 'ir'],
  music: ['patches', 'wavetables', 'kits', 'stems'],
  visual: ['rigs', 'props', 'architecture', 'environments', 'vfx'],
};

/** How the asset's bytes came to exist. All four are legal under Zero-AI Law; generative weights are not. */
export type VaultOrigin = 'deterministic_code' | 'deterministic_dsp' | 'human_recording' | 'cc0_recording';

export interface ZeroAiAttestation {
  ai_generated_pixels: 0;
  ai_generated_samples: 0;
  method: string;
}

export interface VaultAsset {
  /** `<domain>.<category>.<name>` */
  id: string;
  domain: VaultDomain;
  category: VaultCategory;
  /** Repo-relative file under `vault/` (recipe JSON, shader source or audio). */
  path: string;
  origin: VaultOrigin;
  /** Capability tags a pull sheet asks for (`weapon:katana`, `clip:run_dash`, `shader:D17`). */
  provides: readonly string[];
  tags: readonly string[];
  /** SPDX expression. */
  license: string;
  zero_ai_attestation: ZeroAiAttestation;
  /** Where it was promoted from. */
  source: string;
  /** `@sakugra/asset-vault` exports that build it (`p2.shinobiRig`). */
  exports?: readonly string[];
  /** Repo-relative module source pinned by SHA-256 in the recipe (promotion gate). */
  module_source?: string;
  summary: string;
}

const STUDIO = 'LicenseRef-Sakugra-Studio-Original';
const CODE: ZeroAiAttestation = { ai_generated_pixels: 0, ai_generated_samples: 0, method: 'closed-form deterministic TypeScript geometry/shader code, hand-authored' };
const DSP: ZeroAiAttestation = { ai_generated_pixels: 0, ai_generated_samples: 0, method: 'deterministic phase-accumulated DSP with integer-hash noise, no generative weights' };
const PKG = 'packages/asset-vault/src';

const recipe = (domain: VaultDomain, category: VaultCategory, name: string, a: { source: string; module: string; exports: string[]; provides: string[]; tags: string[]; summary: string }): VaultAsset => ({
  id: `${domain}.${category}.${name}`, domain, category, path: `vault/${domain}/${category}/${name}.json`, origin: 'deterministic_code',
  provides: a.provides, tags: a.tags, license: STUDIO, zero_ai_attestation: CODE, source: a.source, exports: a.exports, module_source: `${PKG}/${a.module}`, summary: a.summary,
});

const P1 = 'P1 01-nobody-knows-you-reel';
const P2 = 'P2 02-shadow-shinobi-fighter';
const P3 = 'P3 03-autonomous-wildcard-a';
const P4 = 'P4 04-autonomous-wildcard-b';
const GF = 'Group F Style-Max Wave';
const P6 = 'P6 Reference + Web Kit Wave (W4)';
const W2A = 'Wave 2A Cordless Drill Teardown (vault assembly)';
const FH = 'Wave 2A Bicycle Freehub Ratchet (vault assembly)';
const HUMAN: ZeroAiAttestation = { ai_generated_pixels: 0, ai_generated_samples: 0, method: 'real human foley performance, studio-original take; peak-transient window trim, mono downmix and linear fades only, no generative weights' };
const IRL = 'Sakugra IRL demo video stage 2 take';

const foley = (name: string, src: string, provides: string[], tags: string[], summary: string): VaultAsset => ({
  id: `audio.foley.${name}`, domain: 'audio', category: 'foley', path: `vault/audio/foley/${name}_mono_48k24.wav`, origin: 'human_recording',
  provides, tags: ['mono', '48k', '24bit', 'human_recording', ...tags], license: STUDIO, zero_ai_attestation: HUMAN, source: `${IRL} ${src}`, summary,
});

/** Zero-AI mechanical foley rendered by `mechanicalAudio.ts` (mono 16-bit 48 kHz WAV). */
const drillFoley = (name: string, provides: string[], tags: string[], summary: string): VaultAsset => ({
  id: `audio.foley.${name}`, domain: 'audio', category: 'foley', path: `vault/audio/foley/${name}.wav`, origin: 'deterministic_dsp',
  provides, tags: ['mono', '48k', '16bit', 'mechanical', ...tags], license: STUDIO, zero_ai_attestation: DSP, source: W2A,
  exports: ['mechanicalAudio'], summary,
});

const shader = (file: string, provides: string[], summary: string): VaultAsset => ({
  id: `visual.vfx.godot_${file.replace('.gdshader', '')}`, domain: 'visual', category: 'vfx', path: `vault/visual/vfx/godot/${file}`, origin: 'deterministic_code',
  provides: ['engine:godot_4.7.2', ...provides], tags: ['gdshader', 'forward_plus'], license: STUDIO, zero_ai_attestation: CODE, source: P3,
  exports: ['p3.GODOT_SHADER_FILES'], module_source: `${PKG}/p3/godotShaders.ts`, summary,
});

const patch = (name: string, exp: string, summary: string): VaultAsset => ({
  ...recipe('music', 'patches', name, { source: P1, module: 'p1/voices.ts', exports: [`p1.${exp}`], provides: [`instrument:${name}`], tags: ['phase_accumulated', '48k'], summary }),
  zero_ai_attestation: DSP,
});

const M1B = 'Wave M1b Flagship Synth + S-rave vault';
const INST = 'packages/sfx-foley/src/music/engine/inst';

/** Vaulted harmonic wavetable recipe; the JSON carries the `recipe` from `wavetableRecipes.ts`. */
const wavetableRecipe = (name: string, provides: string[], summary: string): VaultAsset => ({
  id: `music.wavetables.${name}`, domain: 'music', category: 'wavetables', path: `vault/music/wavetables/${name}.json`, origin: 'deterministic_code',
  provides: [`wavetable:${name}`, ...provides], tags: ['harmonic_recipe', 'mipmapped_11_octave', 'radix2_ifft', '48k', 'srave'], license: STUDIO, zero_ai_attestation: CODE,
  source: M1B, exports: [`WAVETABLE_RECIPES.${name}`], module_source: `${INST}/wavetableRecipes.ts`, summary,
});

/** Vaulted S-rave patch; the JSON carries `instrument` + `patch` from `sravePatches.ts`. */
const sravePatch = (name: string, module: string, provides: string[], tags: string[], summary: string): VaultAsset => ({
  id: `music.patches.${name}`, domain: 'music', category: 'patches', path: `vault/music/patches/${name}.json`, origin: 'deterministic_code',
  provides: [`instrument:${name}`, 'music:srave', ...provides], tags: ['phase_accumulated', '48k', 'srave', ...tags], license: STUDIO, zero_ai_attestation: DSP,
  source: M1B, exports: [`SRAVE_VAULT_PATCHES.${name}`], module_source: `${INST}/${module}`, summary,
});

const VC = 'Velvet Cloud DSP-Modeled Sound Suite (Sakugra original Float64 synthesis)';

/** Vaulted Velvet Cloud patch or drum kit from `velvetCloudSuite.ts`. */
const velvetCloudAsset = (category: 'patches' | 'kits', name: string, provides: string[], tags: string[], summary: string): VaultAsset => ({
  id: `music.${category}.${name}`, domain: 'music', category, path: `vault/music/${category}/${name}.json`, origin: 'deterministic_code',
  provides: [`instrument:${name}`, 'music:velvet_cloud', ...provides], tags: ['phase_accumulated', '48k', 'velvet_cloud', ...tags], license: STUDIO, zero_ai_attestation: DSP,
  source: VC, exports: [`VELVET_CLOUD_VAULT_PATCHES.${name}`], module_source: `${INST}/velvetCloudSuite.ts`, summary,
});

export const VAULT_CATALOG: readonly VaultAsset[] = [
  // ---- visual/rigs
  recipe('visual', 'rigs', 'shadow_shinobi', { source: P2, module: 'p2/rig.ts', exports: ['p2.shinobiRig', 'p2.SHINOBI_SHAPE', 'p2.SOCKET'], provides: ['rig:shinobi', 'rig:humanoid', 'attire:shinobi'], tags: ['welded_attire', 'sockets'], summary: 'Welded rig-core humanoid with shinobi attire, hilt/sheath/hand sockets and its own ramp palette.' }),
  recipe('visual', 'rigs', 'shinobi_state_clips', { source: P2, module: 'p2/states.ts', exports: ['p2.STATE_TABLE', 'p2.evalState', 'p2.evalAllStates'], provides: STATE_IDS.map((s) => `clip:${s}`), tags: ['combat', 'movement', '60fps'], summary: 'All 9 combat/movement state clips (idle, dash, wall jump, combo, iaijutsu, kunai volley, parry, stagger, kneel).' }),
  recipe('visual', 'rigs', 'shinobi_cloth', { source: P2, module: 'p2/cloth.ts', exports: ['p2.shinobiWardrobe', 'p2.pinTable'], provides: ['cloth:scarf', 'cloth:obi', 'cloth:verlet'], tags: ['verlet', 'diagonal_rungs'], summary: '9/10-rung diagonal Verlet scarf and obi tails pinned to rig sockets.' }),
  // ---- visual/props
  recipe('visual', 'props', 'shinobi_weapons', { source: P2, module: 'p2/weapons.ts', exports: ['p2.shinobiArsenal', 'p2.kunaiFlight'], provides: ['weapon:katana', 'weapon:scabbard', 'weapon:kunai'], tags: ['WeaponSpec'], summary: 'Katana, hip scabbard and kunai WeaponSpecs plus fanned kunai flight.' }),
  recipe('visual', 'props', 'mirror_bust', { source: P1, module: 'p1/bust.ts', exports: ['p1.bustMeshes'], provides: ['prop:mirror_bust', 'prop:bust', 'vfx:mask_shatter'], tags: ['852_tri_face', 'voronoi_shards'], summary: 'Monumental sculpted bust (852-tri face mask on ovoid head, lofted chest) with 46 rigid Voronoi mask shards and plinth.' }),
  recipe('visual', 'props', 'armillary_sphere', { source: P4, module: 'p4/diorama.ts', exports: ['p4.buildRings', 'p4.ringQuat'], provides: ['prop:armillary_sphere'], tags: ['turning_rings', 'bronze'], summary: 'Three turning armillary rings with jewel emission.' }),
  recipe('visual', 'props', 'crystal_obelisk_shards', { source: P4, module: 'p4/diorama.ts', exports: ['p4.buildShards', 'p4.shardInto'], provides: ['prop:crystal_obelisk', 'vfx:rigid_shards'], tags: ['pre_fractured', '24_shards'], summary: 'Four crystal obelisks pre-fractured into 24 rigid hexahedral shards each.' }),
  recipe('visual', 'props', 'founder_atelier_bust', { source: GF, module: 'p5/founderAtelierBust.ts', exports: ['p5.buildFounderAtelierBust', 'p5.rasterizeFounderBustGbuffer'], provides: ['prop:founder_atelier_bust', 'prop:atelier_bust', 'prop:sculpture_bust'], tags: ['portrait_sculpt', 'crease_contours', 'kit_gbuffer'], summary: 'Watertight founder portrait sculpt with wavy curtain hair, classical shoulders, turned socle and stepped museum plinth; crease G-buffer.' }),
  recipe('visual', 'props', 'zeus_helix_bust', { source: GF, module: 'p5/zeusHelixBust.ts', exports: ['p5.buildZeusHelixBust', 'p5.rasterizeZeusBustGbuffer'], provides: ['prop:zeus_helix_bust', 'prop:mythic_bust'], tags: ['legacy_alias', 'crease_contours', 'kit_gbuffer'], summary: 'Legacy alias redirecting to visual.props.founder_atelier_bust (Founder Atelier Bust); crease G-buffer.' }),
  recipe('visual', 'props', 'botanical_peony_stem', { source: GF, module: 'p5/peonyStemKit.ts', exports: ['p5.buildPeonyBouquet', 'p5.rasterizePeonyGbuffer'], provides: ['prop:peony_stem', 'prop:botanical_flower'], tags: ['tube_sweep', 'sway_phase', 'kit_gbuffer'], summary: 'Three peonies on S-curved stems: ruffled cupped petal stacks, golden-angle stamens, sepals and folded leaves; swayPhase breeze loop.' }),
  recipe('visual', 'props', 'isometric_penrose_totem', { source: GF, module: 'p5/penroseTotemKit.ts', exports: ['p5.buildPenroseTotemSpec', 'p5.renderPenroseTotemGbuffer'], provides: ['prop:penrose_totem', 'arch:penrose_stairs'], tags: ['isometric', 'impossible_figure', 'vector_poster'], summary: 'Flat vector iso plinth with impossible 3-bar Penrose brick loop, eyeball orbs, ringed planets, vine and flaming chalice; poster + G-buffer, looping phase.' }),
  recipe('visual', 'props', 'winged_victory_statue', {
    source: P6,
    module: 'p6/wingedVictoryStatue.ts',
    exports: ['p6.buildWingedVictoryMeshes', 'p6.buildWingedVictoryImportedMesh', 'p6.wingedVictoryObjText', 'p6.rasterizeWingedVictoryGbuffer'],
    provides: ['prop:winged_statue', 'prop:sculpture_mesh', 'mesh:winged_victory'],
    tags: ['classical_statue', 'feathered_wings', 'kit_gbuffer', 'obj_export'],
    summary: 'Classical winged Victory sculpture with multi-tier feathered wings, wind-fluted chiton drapery, internal ribcage core for two-sided X-ray, and diagonal ceremonial sword.',
  }),
  recipe('visual', 'props', 'mechanical_primitives', {
    source: W2A,
    module: 'p6/mechanicalPrimitives.ts',
    exports: ['p6.buildSpurGearMesh', 'p6.buildInternalRingGearMesh', 'p6.buildHelicalSpringMesh', 'p6.buildMotorCoreMeshes', 'p6.buildChuckJawsMeshes', 'p6.buildPowerSystemMeshes', 'p6.buildDrillHousingClamshellMesh'],
    provides: ['prop:spur_gear', 'prop:planetary_gearset', 'prop:helical_spring', 'prop:dc_motor_core', 'prop:chuck_jaws'],
    tags: ['involute_gears', 'planetary', 'helical_spring', 'flat_shaded', 'detmath'],
    summary: 'Reusable deterministic mechanical primitives: involute-approximation spur and internal ring gears, helical compression spring, brushed DC motor core, 3-jaw chuck with fluted bit, 18650 power system and cutaway clamshell.',
  }),
  recipe('visual', 'props', 'cordless_drill_cutaway', {
    source: W2A,
    module: 'p6/cordlessDrillAssembly.ts',
    exports: ['p6.buildCordlessDrillInternalMeshes', 'p6.buildCordlessDrillShellMeshes', 'p6.rasterizeCordlessDrillGbuffer', 'p6.evalDrillKinematics'],
    provides: ['prop:cordless_drill', 'prop:drill_cutaway', 'mesh:cordless_drill'],
    tags: ['cutaway', 'two_stage_planetary_16x', 'clutch_detents', 'kit_gbuffer', 'subsystem_spotlight'],
    summary: 'Cordless drill cutaway at the 60 fps kinematic pose: motor, two 4:1 planetary stages, slip clutch with detent balls, chuck jaws and 18V pack inside a peelable clamshell; ortho kit G-buffer.',
  }),
  recipe('visual', 'vfx', 'mechanism_beat_kit', {
    source: FH,
    module: 'p6/mechanismBeatClock.ts',
    exports: ['p6.buildMechanismBeatTimeline', 'p6.FREEHUB_BEAT_SPEC', 'p6.evalFreehubKinematics', 'p6.buildFreehubHudState', 'p6.renderCutawayParticlesRgba', 'renderPitchToBeatImpulseTrain'],
    provides: ['vfx:mechanism_beat_clock', 'vfx:cutaway_particles', 'vfx:pitch_to_beat'],
    tags: ['pitch_to_beat', 'slow_mo_clock', 'cutaway_particles', 'sample_exact_impulses', 'detmath'],
    summary: 'Mechanism-as-Beat kit: a Pitch-to-Beat impulse clock that slows a 256 Hz mechanical buzz into a 120 BPM groove, freehub kinematic pose per frame, sample-exact impulse events and deterministic cutaway spark / torque-flow particle plates.',
  }),
  recipe('visual', 'vfx', 'engineering_hud_kit', {
    source: FH,
    module: 'p6/engineeringHudKit.ts',
    exports: ['p6.renderEngineeringHudFrame'],
    provides: ['hud:engineering_dashboard', 'hud:analog_tach', 'hud:step_sequencer'],
    tags: ['retro_engineering_hud', 'analog_tach', 'step_sequencer', 'detmath'],
    summary: 'Retro Engineering HUD kit: transport label, title block, analog tachometer gauge and a lit-step pawl sequencer rendered deterministically over a cutaway frame.',
  }),
  recipe('visual', 'props', 'bicycle_freehub_cutaway', {
    source: FH,
    module: 'p6/bicycleFreehubAssembly.ts',
    exports: ['p6.buildFreehubInternalMeshes', 'p6.buildFreehubShellMeshes', 'p6.rasterizeFreehubGbuffer', 'p6.rotateAboutZ', 'p6.evalFreehubKinematics'],
    provides: ['prop:bicycle_freehub', 'prop:ratchet_pawls', 'prop:cassette_sprockets', 'mesh:bicycle_freehub'],
    tags: ['cutaway', 'ratchet_36_tooth', 'spring_pawls_x3', 'cassette_5_cog', 'kit_gbuffer', 'zone_spotlight'],
    summary: 'Bicycle freehub cutaway at the 60 fps kinematic pose: face-on 36-tooth sawtooth ratchet ring, 3 spring-loaded steel pawls, driver body with pawl pockets, 12 chrome bearing balls, hollow thru-axle with lock ring and a stepped 5-cog cassette, inside a peelable cobalt hub shell; ortho kit G-buffer.',
  }),
  { ...drillFoley('freehub_pawl_snap', ['foley:freehub_pawl_snap', 'foley:ratchet_pawl'], ['pawl_snap', 'steel_ping'], 'Spring-loaded steel pawl snap: dry sub-12 ms click, 6.8 kHz hardened edge ping, damped 1.15 kHz aluminium hub body and air sparkle (0.12 s mono 48 kHz).'), source: FH, exports: ['renderFreehubPawlSnap'] },
  recipe('visual', 'props', 'tourbillon_escapement', {
    source: 'Calibre I Swiss Lever Tourbillon',
    module: 'p6/tourbillonAssembly.ts',
    exports: ['p6.buildTourbillonInternalMeshes', 'p6.buildTourbillonBridgeMeshes', 'p6.rasterizeTourbillonGbuffer', 'p6.evalTourbillonKinematics', 'p6.tourbillonEscapementContactPoint'],
    provides: ['prop:tourbillon_escapement', 'prop:swiss_lever_fork', 'prop:balance_hairspring', 'mesh:tourbillon_escapement'],
    tags: ['horology', 'swiss_lever_3phase', 'club_tooth_15', 'breguet_hairspring', 'ruby_pallets', 'kit_gbuffer'],
    summary: 'Calibre I Swiss Lever Tourbillon cutaway at the 60 fps kinematic pose: 5 coupled strata (mainplate, cutaway mainspring barrel, 3-wheel going train, orbiting 3-arm tourbillon carriage with 15-tooth club-tooth escape wheel and crimson ruby pallet fork, and free-sprung balance wheel with radially breathing Breguet hairspring) plus peelable bridge shell.',
  }),
  { ...drillFoley('escapement_triple_tick', ['foley:escapement_triple_tick', 'foley:watch_escapement'], ['swiss_lever', 'ruby_impulse', 'triple_tick'], 'Authentic 3-phase Swiss Lever escapement tick: sub-2 ms steel unlock click, 6.8/11.4 kHz synthetic ruby impulse ping, and 1.8 kHz banking-pin drop (0.14 s mono 48 kHz).'), source: 'Calibre I Swiss Lever Tourbillon', exports: ['renderEscapementTripleTick', 'renderTourbillonEscapementTrain'] },
  { ...drillFoley('mainspring_wind_ratchet', ['foley:mainspring_wind', 'foley:crown_ratchet'], ['crown_wind', 'horology_ratchet'], 'Precision watchmaker crown mainspring winding ratchet: crisp rising-tension brass click train with damped case resonance (0.22 s mono 48 kHz).'), source: 'Calibre I Swiss Lever Tourbillon', exports: ['renderMainspringWindRatchet'] },
  drillFoley('dc_motor_whine', ['foley:dc_motor_whine', 'foley:motor_whir'], ['commutator_256hz', 'brush_fizz'], 'Brushed DC motor whine: 256 Hz commutator fundamental, armature-slot harmonics and 3.5-9 kHz brush fizz (0.28 s mono 48 kHz).'),
  drillFoley('clutch_ratchet_click', ['foley:clutch_ratchet_click', 'foley:mechanical_click'], ['detent', 'steel_ping'], 'Clutch detent snap: dry steel click, damped 480 Hz collar body and brief 10-16 kHz sparkle (0.14 s mono 48 kHz).'),
  drillFoley('chuck_jaw_ratchet', ['foley:chuck_jaw_ratchet', 'foley:gear_mesh'], ['three_pulse', 'steel_overtones'], 'Tight 3-pulse chuck-jaw ratchet at 5 / 60 / 115 ms with 2.8, 5.9 and 9.2 kHz steel overtones (0.18 s mono 48 kHz).'),
  recipe('visual', 'props', 'calligraphy_seal', { source: P4, module: 'p4/seal.ts', exports: ['p4.stampSeal', 'p4.VERMILION'], provides: ['stamp:seal', 'typography:colophon'], tags: ['5_stroke', 'vermilion'], summary: '5-stroke calligraphy colophon seal stamper (relief and intaglio cuts, paper tooth).' }),
  // ---- visual/architecture
  recipe('visual', 'architecture', 'keystone_arch', { source: P3, module: 'p3/architecture.ts', exports: ['p3.buildArchitecture', 'p3.buildKeystone'], provides: ['arch:keystone_arch', 'arch:column', 'arch:plinth', 'arch:masonry'], tags: ['voussoirs', 'lathe'], summary: 'Nine-voussoir masonry arch with removable keystone, piers, imposts, plinth and two lathe-turned columns.' }),
  recipe('visual', 'architecture', 'mirror_arch_pedestal', { source: P1, module: 'p1/bust.ts', exports: ['p1.mirrorArchMeshes', 'p1.MIRROR_ARCH'], provides: ['arch:mirror_frame', 'arch:pedestal'], tags: ['tube_sweep'], summary: 'Arched mirror frame (swept tube) with mirror-glass fan.' }),
  recipe('visual', 'architecture', 'stepped_plinth', { source: P4, module: 'p4/diorama.ts', exports: ['p4.buildStatic', 'p4.groundAt'], provides: ['arch:stepped_plinth', 'arch:dais'], tags: ['octagonal'], summary: 'Stepped octagonal dais and pedestal with walkable height query.' }),
  // ---- visual/environments
  recipe('visual', 'environments', 'drafting_vault', { source: P3, module: 'p3/architecture.ts', exports: ['p3.buildArchitecture', 'p3.buildFloor'], provides: ['env:drafting_vault', 'floor:checker'], tags: ['ir:audio.ir.small_stone_chamber'], summary: 'Stone drafting-vault stage: arch kit on a subdivided checker floor; pairs with audio.ir.small_stone_chamber.' }),
  recipe('visual', 'environments', 'sanctuary_island', { source: P4, module: 'p4/diorama.ts', exports: ['p4.buildStatic', 'p4.buildRings', 'p4.buildShards'], provides: ['env:floating_island'], tags: ['ir:audio.ir.small_stone_chamber'], summary: 'Floating octagonal sanctuary island with dais, armillary, mast and obelisks.' }),
  recipe('visual', 'environments', 'dreamscape_courtyard', { source: GF, module: 'p5/dreamscapeCourtyard.ts', exports: ['p5.buildDreamscapeCourtyard', 'p5.dreamscapeShadowScene', 'p5.rasterizeDreamscapeGbuffer'], provides: ['env:dreamscape_courtyard', 'arch:pool_ladder', 'arch:keyhole_arch'], tags: ['sun_shadow_mask', 'kit_gbuffer'], summary: 'Sunlit dreamscape courtyard: keyhole sea arch, rose colonnade, Escher stairs, sunk pool with brass ladder; analytic shadow scene.' }),
  // ---- visual/vfx
  recipe('visual', 'vfx', 'voronoi_glass_fracture', { source: P1, module: 'p1/voronoi.ts', exports: ['p1.voronoiGlassFracture'], provides: ['vfx:glass_fracture', 'vfx:screen_shatter'], tags: ['screen_space'], summary: 'Deterministic jittered-grid Voronoi glass fracture: release mask + crack-line glow.' }),
  recipe('visual', 'vfx', 'keystone_shatter', { source: P3, module: 'p3/architecture.ts', exports: ['p3.buildKeystoneShards'], provides: ['vfx:shard_shatter'], tags: ['reversible', 'cinema_gpu'], summary: 'Closed-form reversible 3D Voronoi glass shatter (octahedral shards).' }),
  recipe('visual', 'vfx', 'p6_master_strokes', { source: P6, module: 'p6/strokes.ts', exports: ['p6.masterStrokes', 'p6.subjectContours', 'p6.burinSwell', 'p6.copperplateWidth', 'p6.resampleArc'], provides: ['stroke:copperplate_oval', 'stroke:swan_neck_s', 'stroke:burin_swell', 'stroke:golden_spiral', 'stroke:deco_sunburst', 'contours:founder_bust', 'contours:zeus_bust', 'contours:peony_bouquet', 'contours:penrose_totem', 'contours:gothic_vault', 'contours:swallow_crane'], tags: ['ref_stroke', 'contour_polylines', 'width_profile', 'lazy_cache'], summary: 'Master reference curves with analytic width profiles (copperplate oval + swan-neck S, burin swell, golden compass spiral, Deco sunburst) and lazily traced subject ContourPolylineSets for the contour spark reveal.' }),
  recipe('visual', 'vfx', 'p6_intent_conductor', { source: P6, module: 'p6/conductor.ts', exports: ['p6.snapGestureToReference', 'p6.extractGestureSignals', 'p6.protractorMatch', 'p6.evalTimingAt'], provides: ['mocap:intent_snap', 'mocap:gesture_signals', 'vfx:contour_reveal_timing'], tags: ['protractor', 'rotation_clamp_20deg', 'safe_zone_9x16', 'safe_zone_16x9'], summary: 'Non-artist mocap intent snapping: keeps the human arc-length timing, chord/sweep, pinch gates and foley markers, swaps the squiggle for the Protractor-nearest master curve fitted to the safe zone.' }),
  recipe('visual', 'vfx', 'p6_deterministic_webkit', { source: P6, module: 'p6/webKit.ts', exports: ['p6.WEB_TOKENS', 'p6.toCss', 'p6.auditWebTokens', 'p6.layoutWebArchetype', 'p6.evalScrollTechnique', 'p6.rasterizeWebShowcaseRgba'], provides: ['web:tokens_v4', 'web:token_audit', 'web:layout_archetypes', 'web:scroll_techniques', 'web:showcase_raster'], tags: ['design_system_v4', 'wcag_aa', 'scroll_A_E', 'zero_ai_raster'], summary: 'DESIGN_SYSTEM_V4 tokens + WCAG/vermilion-law audit, 7 responsive layout archetypes, scroll techniques A-E as exact frame state, and a deterministic desktop + mobile website RGBA renderer.' }),
  shader('cartridge_post.gdshader', ['shader:godot_cartridge_post', ...GODOT_CARTRIDGE_PORTS.map((p) => `shader:${p.code}`)], 'Seven Style Cartridge kernels (D20, C12, D17, C15, C14, D16, E21) as one Godot canvas_item post shader.'),
  shader('gbuffer.gdshader', ['shader:godot_gbuffer'], 'Unshaded G-buffer pass: view normal + part id + depth, optional affine vertex snapping.'),
  shader('glass_cauchy.gdshader', ['shader:godot_glass_cauchy'], 'Dispersive glass, 3-wavelength Cauchy refraction.'),
  shader('beam_coaxial.gdshader', ['shader:godot_beam'], 'Additive coaxial volumetric beam on an open cylinder.'),
  shader('floor_checker.gdshader', ['shader:godot_floor_checker'], 'World-space checker floor.'),
  // ---- music/patches
  patch('felt_piano', 'feltPiano', 'Felt piano: soft hammer, stiff-string inharmonic partials, upper partials die first.'),
  patch('glass_bell', 'glassBell', 'Inharmonic glass bell (1, 2.76, 5.40, 8.93) with tremolo shimmer.'),
  patch('heartbeat', 'heartbeat', 'Heartbeat sub pulse: phase-integrated 58 -> 40 Hz lub-dub with felt click.'),
  patch('glass_pad', 'glassPad', 'Glass-organ pad tone with chorus width and slow integrated vibrato.'),
  {
    id: 'music.patches.warm_bass',
    domain: 'music',
    category: 'patches',
    path: 'vault/music/patches/warm_bass.json',
    origin: 'deterministic_code',
    provides: ['music:bass', 'music:warm_bass', 'music:synth_bass'],
    tags: ['phase_accumulated', '48k', 'adaa', 'mono_sub'],
    license: STUDIO,
    zero_ai_attestation: DSP,
    source: 'Music Musicality Overhaul v2 (Slice 2 TONE-PITCHED)',
    module_source: 'packages/sfx-foley/src/music/engine/inst/warmBass.ts',
    summary: 'Warm mono bass v2: 30 Hz Butterworth HPF, ADAA waveshaping, post-LPF and 40 ms legato glide across Chrome/Noir/Gilded/Phosphor presets.',
  },
  {
    id: 'music.patches.unison_pulse',
    domain: 'music',
    category: 'patches',
    path: 'vault/music/patches/unison_pulse.json',
    origin: 'deterministic_code',
    provides: ['music:lead', 'music:arp', 'music:unison_pulse'],
    tags: ['phase_accumulated', '48k', 'adaa', 'unison'],
    license: STUDIO,
    zero_ai_attestation: DSP,
    source: 'Music Musicality Overhaul v2 (Slice 2 TONE-PITCHED)',
    module_source: 'packages/sfx-foley/src/music/engine/inst/warmUnison.ts',
    summary: 'Warm asymmetric unison v2: 7/3-voice detuned pulse/saw synth with side-only stereo width, ADAA warmth and post-LPF across Chrome lead/arp and Noir braam.',
  },
  {
    id: 'music.patches.supersaw_v2',
    domain: 'music',
    category: 'patches',
    path: 'vault/music/patches/supersaw_v2.json',
    origin: 'deterministic_code',
    provides: ['music:supersaw', 'music:supersaw_v2', 'music:rave_lead', 'music:lead'],
    tags: ['phase_accumulated', '48k', 'polyblep', 'zdf_ladder', 'unison', 'mpe'],
    license: STUDIO,
    zero_ai_attestation: DSP,
    source: 'Wave M1 Flagship Synth (M1b)',
    module_source: 'packages/sfx-foley/src/music/engine/inst/supersawV2.ts',
    summary: 'Flagship 1..16-voice Supersaw v2: JP-8000 / linear / super_exp detune up to 100 cents, random or retrig-spread phases, per-voice HPF, mono sub, 220 Hz side-HPF width, svf2/ladder4 filter, LFO/ModRoute matrix and MPE pitchBend & timbre.',
  },
  {
    id: 'music.patches.wavetable_synth',
    domain: 'music',
    category: 'patches',
    path: 'vault/music/patches/wavetable_synth.json',
    origin: 'deterministic_code',
    provides: ['music:wavetable', 'music:morph_lead', 'music:pad'],
    tags: ['phase_accumulated', '48k', 'mipmapped', 'zdf_ladder', 'wavefolder', 'mpe'],
    license: STUDIO,
    zero_ai_attestation: DSP,
    source: 'Wave M1 Flagship Synth (M1b)',
    module_source: 'packages/sfx-foley/src/music/engine/inst/wavetable.ts',
    summary: 'Flagship 11-octave mipmapped wavetable synth: Hermite phase interpolation, linear frame morph, bend/sync/fm/fold phase warp, ADAA wavefolder, 1..16-voice unison, ADSR/MSEG, LFO/ModRoute matrix, MPE, svf2/ladder4 filter; vaulted recipes or SHA-256 pinned external .wt/.wav banks.',
  },
  {
    id: 'music.wavetables.flagship_banks',
    domain: 'music',
    category: 'wavetables',
    path: 'vault/music/wavetables/flagship_banks.json',
    origin: 'deterministic_code',
    provides: [
      'wavetable:chrome_glass',
      'wavetable:acid_morph',
      'wavetable:vocal_formant',
      'wavetable:hyper_prism',
      'wavetable:sub_organ',
    ],
    tags: ['mipmapped', 'band_limited', '48k', '16_frames', '11_mips', 'radix2_ifft'],
    license: STUDIO,
    zero_ai_attestation: DSP,
    source: 'Wave M1 Flagship Synth (M1b)',
    module_source: 'packages/sfx-foley/src/music/engine/inst/wavetableBank.ts',
    summary: 'Five deterministic 16-frame, 11-octave mipmapped band-limited wavetable banks (chrome_glass, acid_morph, vocal_formant, hyper_prism, sub_organ) resynthesized from closed-form detMath spectra by radix-2 IFFT.',
  },
  // ---- music/wavetables (S-rave harmonic recipes) + music/patches (S-rave)
  wavetableRecipe('hyper_saw_morph', ['wavetable:hyper_saw', 'music:rave_lead'], 'Soft rounded saw -> full saw -> presence-boosted, phase-scattered hyper saw; 32 frames.'),
  wavetableRecipe('acid_reese_fold', ['wavetable:acid', 'wavetable:reese', 'music:rave_bass'], 'Hollow square -> acid squelch with a climbing resonant bump -> odd-heavy folded reese grit; 32 frames.'),
  wavetableRecipe('glass_formant_arp', ['wavetable:formant', 'wavetable:glass', 'music:rave_arp'], 'Glassy vowel formant sweep (oo -> ah -> ee) over a thin series with glass partials; 24 frames.'),
  wavetableRecipe('digital_bell_sync', ['wavetable:bell', 'wavetable:sync', 'music:rave_lead'], 'Narrow bell peak marching up the harmonic series, the spectral signature of a swept hard sync; 32 frames.'),
  sravePatch('rave_supersaw', 'supersawV2.ts', ['music:supersaw', 'music:rave_lead', 'music:lead'], ['unison_16', 'jp8k', 'zdf_ladder', 'mpe'], 'S-rave anthem: 16-voice JP-8000 supersaw v2, 0.7 side width, mono sub, ladder cutoff breathing on a 1-bar LFO, MPE timbre -> detune.'),
  sravePatch('rave_wt_lead', 'wavetable.ts', ['music:wavetable', 'music:rave_lead', 'music:lead'], ['wavetable:hyper_saw_morph', 'phase_warp_bend', 'zdf_ladder', 'mpe'], 'S-rave wavetable lead on hyper_saw_morph: env-swept morph, bend warp, 5-voice super_exp unison, macro-gated 8th-note vibrato.'),
  sravePatch('rave_arp_pluck', 'subtractive.ts', ['music:arp', 'music:pluck', 'music:rave_arp'], ['patch_version_2', 'svf2', 'mseg'], 'S-rave arp pluck: subtractive patchVersion 2 pulse-morph through the SVF with an MSEG pluck and tension-gated 16th S&H filter.'),
  // ---- music/patches & music/kits (Velvet Cloud DSP-modeled suite)
  velvetCloudAsset('patches', 'velvet_organ_pad', ['music:pad', 'music:organ_pad', 'music:chorus_pad'], ['organ_string', 'dual_bbd_chorus', 'rotary_6_65hz', 'dark_fdn'], 'Velvet Cloud ethereal organ-string pad: 5-voice asymmetric detune (-7.2..+13.5c), 6.65 Hz rotary shimmer, dual-BBD stereo chorus (S/M ~ 0 dB), warm 12 dB ladder + 1-pole rolloff, and dark FDN hall.'),
  velvetCloudAsset('patches', 'velvet_glide_sub', ['music:sub', 'music:sub_bass', 'music:808_sub'], ['mono_sub', 'portamento', 'asymmetric_warmth'], 'Velvet Cloud sustained mono sub-bass: strictly mono (L === R) phase-accumulated sine with asymmetric soft warmth (H2 ~ -17 dB), 235 Hz LPF, and smooth S-curve portamento glide.'),
  velvetCloudAsset('patches', 'velvet_clip_kick', ['music:kick', 'music:trap_kick', 'drum:kick'], ['mono_kick', 'pitch_sweep_172_47', 'flat_top_clip'], 'Velvet Cloud clipped earthquake kick: strictly mono 172 -> 47 Hz two-stage pitch sweep, crisp beater knock, and flat-top soft-hard clipping over 125 ms handing cleanly into the sustained sub.'),
  velvetCloudAsset('patches', 'velvet_wide_snare', ['music:snare', 'music:clap', 'drum:snare'], ['body_205hz', 'clap_4tap', 'wide_stereo'], 'Velvet Cloud layered trap snare + wide clap: mono 205 Hz wooden shell body, 4-tap decorrelated wide stereo clap (S/M ~ 0 dB), 2.65/7.2 kHz crisp wires, and tight stereo room bloom.'),
  velvetCloudAsset('patches', 'velvet_trap_hat', ['music:hihat', 'music:hat', 'drum:hat'], ['inharmonic_6osc', 'hpf_3800hz', 'closed_roll_open'], 'Velvet Cloud metallic trap hi-hat: 6-oscillator inharmonic cluster + seeded noise, 4-pole 3.8 kHz HPF, 6.3/12.6 kHz shimmer peaks, supporting closed (42), fast-roll (44), and open (46) modes.'),
  velvetCloudAsset('kits', 'velvet_trap_kit', ['music:drum_kit', 'music:trap_kit', 'drum:kit'], ['gm_map', 'kick_snare_hat', '148bpm_halftime'], 'Velvet Cloud unified trap drum kit mapping MIDI 36 (clipped kick), 38/39/40 (wide layered snare/clap), and 42/44/46 (closed/roll/open metallic trap hats).'),
  // ---- audio
  {
    id: 'audio.impacts.sub_drop_85_30', domain: 'audio', category: 'impacts', path: 'vault/audio/impacts/sub_drop_85_30_mono_48k16.wav', origin: 'deterministic_dsp',
    provides: ['impact:sub_drop', 'impact_layer:sub'], tags: ['mono', '48k', '16bit', 'S2_layer_4'], license: STUDIO, zero_ai_attestation: DSP, source: 'Wave 2 Slice 3',
    exports: ['renderSubDrop'], module_source: `${PKG}/audio.ts`, summary: 'S2 layer 4: phase-locked strictly-mono sub drop 85 -> 30 Hz, 340 ms (1-channel WAV, S/M = -inf).',
  },
  {
    id: 'audio.ir.small_stone_chamber', domain: 'audio', category: 'ir', path: 'vault/audio/ir/small_stone_chamber_stereo_48k16.wav', origin: 'deterministic_dsp',
    provides: ['ir:stone_room', 'ir:stereo'], tags: ['stereo', 'decorrelated', 'rt60_low_0.3s_mid_0.2s_high_0.1s', '48k', '16bit'], license: STUDIO, zero_ai_attestation: DSP, source: 'Wave 2 Slice 3',
    exports: ['renderStoneChamberIr'], module_source: `${PKG}/audio.ts`, summary: 'Decorrelated stereo stone-chamber IR with frequency-dependent RT60 (lows ring longest, air dies first), 170 ms.',
  },
  foley('pen_scratch', 'shot1_pen_scratch_1.wav @ 53-220 ms', ['foley:pen_scratch', 'foley:pen_on_paper'], ['paper', 'scratch', 'transient'], 'Real pen nib scratching paper: 167 ms peak-transient excerpt (mono 48 kHz / 24-bit).'),
  foley('brush_swatter', 'shot3_swatter_brush_1.wav @ 585-752 ms', ['foley:brush_swatter', 'foley:swish'], ['cloth', 'swish', 'transient'], 'Real brush / swatter swish: 167 ms peak-transient excerpt (mono 48 kHz / 24-bit).'),
  foley('paper_crumple', 'shot4_paper_crumple_1.wav @ 623-789 ms', ['foley:paper_crumple', 'foley:paper'], ['paper', 'crumple', 'transient'], 'Real paper crumple: 167 ms peak-transient excerpt (mono 48 kHz / 24-bit).'),
  foley('landing_thump', 'shot4_landing_thump_IMG_8753.wav @ 200-367 ms', ['foley:landing_thump', 'impact_layer:body'], ['impact', 'thump', 'transient'], 'Real paper-ball landing thump: 167 ms peak-transient excerpt (mono 48 kHz / 24-bit), usable as an S2 body layer.'),
];

/** Total vault assets, derived from the catalog (never hardcode this in tests). */
export const VAULT_ASSET_COUNT = VAULT_CATALOG.length;

export interface VaultQuery {
  domain?: VaultDomain;
  category?: VaultCategory;
  /** Asset must provide this capability (exact) or one with this prefix when it ends in `:`. */
  provides?: string;
  /** Asset must carry every tag. */
  tags?: readonly string[];
  text?: string;
}

const providesMatch = (a: VaultAsset, cap: string): boolean => a.provides.some((p) => (cap.endsWith(':') ? p.startsWith(cap) : p === cap));

export function queryVaultAssets(filter: VaultQuery = {}, catalog: readonly VaultAsset[] = VAULT_CATALOG): VaultAsset[] {
  const text = filter.text?.toLowerCase();
  return catalog.filter((a) =>
    (!filter.domain || a.domain === filter.domain)
    && (!filter.category || a.category === filter.category)
    && (!filter.provides || providesMatch(a, filter.provides))
    && (!filter.tags || filter.tags.every((t) => a.tags.includes(t)))
    && (!text || `${a.id} ${a.summary} ${a.provides.join(' ')} ${a.tags.join(' ')}`.toLowerCase().includes(text)));
}

export interface AssetPullSpec {
  /** Capability needed (`foley:footstep_wood`, `weapon:katana`). */
  need: string;
  /** Declared new hero element (counts toward the <= 20% bespoke budget). */
  bespoke?: boolean;
  /** Repurpose an existing vault asset: allowed only if it really provides `need`, within +-300 cents. */
  substitute?: { assetId: string; pitchCents?: number };
}

export interface AssetPullSheet {
  vault_hits: { need: string; assetId: string }[];
  vault_gaps: string[];
  bespoke: string[];
  rejected: { need: string; reason: string }[];
  /** vault_hits / all requests, in percent. */
  stagingPct: number;
  ok: boolean;
}

/** S4 resampling cap: beyond +-300 cents switch to a different vault recording. */
export const MAX_PITCH_CENTS = 300;
export const MIN_STAGING_PCT = 80;

/**
 * Pull-Sheet First: resolve each need against the vault. A substitute that does not provide the
 * need is an impersonation hack (watch tick pitched into a footstep) and is rejected outright.
 */
export function buildAssetPullSheet(requestedSpecs: readonly AssetPullSpec[], catalog: readonly VaultAsset[] = VAULT_CATALOG): AssetPullSheet {
  const sheet: AssetPullSheet = { vault_hits: [], vault_gaps: [], bespoke: [], rejected: [], stagingPct: 0, ok: false };
  for (const r of requestedSpecs) {
    if (r.substitute) {
      const sub = catalog.find((a) => a.id === r.substitute!.assetId);
      const cents = Math.abs(r.substitute.pitchCents ?? 0);
      if (!sub) sheet.rejected.push({ need: r.need, reason: `substitute ${r.substitute.assetId} is not in the vault` });
      else if (!providesMatch(sub, r.need)) sheet.rejected.push({ need: r.need, reason: `impersonation: ${sub.id} provides [${sub.provides.join(', ')}], not ${r.need}; ingest a real ${r.need} into vault/ first` });
      else if (cents > MAX_PITCH_CENTS) sheet.rejected.push({ need: r.need, reason: `pitch shift ${cents} c exceeds +-${MAX_PITCH_CENTS} c; pull a different vault recording` });
      else sheet.vault_hits.push({ need: r.need, assetId: sub.id });
      continue;
    }
    if (r.bespoke) {
      sheet.bespoke.push(r.need);
      continue;
    }
    const hit = catalog.find((a) => providesMatch(a, r.need));
    if (hit) sheet.vault_hits.push({ need: r.need, assetId: hit.id });
    else sheet.vault_gaps.push(r.need);
  }
  const total = requestedSpecs.length;
  sheet.stagingPct = total ? Math.round((sheet.vault_hits.length / total) * 10000) / 100 : 100;
  sheet.ok = sheet.rejected.length === 0 && sheet.vault_gaps.length === 0 && sheet.stagingPct >= MIN_STAGING_PCT;
  return sheet;
}
