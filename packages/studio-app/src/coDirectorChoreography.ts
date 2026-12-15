/**
 * Per-cartridge human body-movement profiles for the SAKUGRA Co-Director (`coDirectorChoreography.ts`),
 * one per Style Cartridge (`A01..F33`). Split out of `coDirector.ts` to keep both files small.
 */
import { STYLE_CARTRIDGE_BY_ID } from '@sakugra/contracts';
/** Bespoke human body-movement profile per cartridge (Mocap Bible Part 5 + Appendix cheat-sheet). */
export interface StyleChoreographyProfile {
  readonly cameraFraming: string;
  readonly calibrationPose: string;
  readonly speedRhythmRule: string;
  readonly criticalBodyAngleRule: string;
  readonly rigPairing: string;
}

const P = (cameraFraming: string, calibrationPose: string, speedRhythmRule: string, criticalBodyAngleRule: string, rigPairing: string): StyleChoreographyProfile => ({
  cameraFraming,
  calibrationPose,
  speedRhythmRule,
  criticalBodyAngleRule,
  rigPairing,
});

export const STYLE_CHOREOGRAPHY_PROFILES: Readonly<Record<string, StyleChoreographyProfile>> = {
  cybersigil_chrome: P(
    'Chest-up 60-90cm or hand close-up 35-45cm; lens ~10 deg below chin for a heroic low angle.',
    '1s angled 3/4 shoulder turn (never flat front-on), chin tucked 10 deg so bevels catch the top key.',
    'Move like slow submerged mercury: 35 deg axial forearm/wrist roll over 1.5s, crisp 200ms grip clench or sigil point, then freeze dead-still 1.5s.',
    'Keep rotating wrist/shoulder 20-35 deg so chrome bands ripple over the plates; zero frantic shaking.',
    'HeroHandActor (liquid-metal spell) or armored CapsuleCharacter + CF_Halo sigil; 1-Euro minCutoff 1.2, beta 0.03.',
  ),
  solarized_y2k_ui: P(
    '45-65cm waist/chest-up; both hands inside the middle 70% of frame width.',
    '1s both palms open to the lens at shoulder width.',
    'DJ / tactile UI: clean pinch, 20cm horizontal fader scrub, head/shoulder bounce on quarter-note beats.',
    'Keep the palm square to the lens while pinching so palmScale never foreshortens.',
    'Dual-hand HeroHandActor + PortraitForge visor bust; pinchDrivesCell 2-12px, kick/snare contrast pulses.',
  ),
  haunted_phosphor: P(
    '40-55cm tight eye-level, face filling ~70% of frame height (slightly too close).',
    '1s blank unblinking deadpan stare into the lens.',
    'Uncanny micro-motion: head 95% still for 2s (eyes/jaw only), then one fast 25 deg tilt or 10cm lean-in and freeze again.',
    'Chin locked; let eye darts and the single sudden snap carry the shot.',
    'PortraitForge (photoLuma 0.55) or rgbaToDepthDome silhouette; head minCutoff 0.9 + 8fps frame-hold stutter.',
  ),
  vermilion_punk_zine: P(
    '200-260cm full body (or 50cm fist close-up), 8-12 deg Dutch tilt.',
    '1s wide-stance T-pose (full body) or flat open palm (hand).',
    'Snappy on-twos (8-10fps holds): 12cm dip before the jump/punch/V-sign, hold each apex 0.5s like a Xerox cutout.',
    'Elbows and knees away from the torso (negative-space gaps); zero subtle finger wiggles.',
    'CapsuleCharacter via runPipeline (amplitude 0.48) or HeroHandActor PEACE_V / CLOSED_FIST.',
  ),
  angelcore_silver_foil: P(
    '50-80cm medium bust + both hands.',
    '1s open palms at chest level.',
    'Slow symmetrical arcs: raise both hands waist-to-crown over 2s, touch index fingertips to fire the starburst, then slowly splay all 10 fingers.',
    'Mirror both arms exactly; fingertip convergence in front of the sternum or forehead.',
    '2-hand HeroHandActor (fingertip-touch trigger) or CapsuleCharacter + tilted CF_Halo + cloth-sim wings/scarf.',
  ),
  dore_engraving: P(
    '60-90cm medium bust or 220cm full-body theatrical staging.',
    '1s classical contrapposto or neutral bust hold.',
    'Statuesque tableaux: slow 15-30 deg head/chest turns, then hold the Dore pose 1.5s.',
    'Turn slowly so hatch lines steer along surface normals; no jittery hand shakes.',
    'PortraitForge bust, CapsuleCharacter + 6x5 Verlet cloak, or silhouetteDistanceDome depth mesh.',
  ),
  maritime_1bit_stipple: P(
    '220-300cm full-body landscape, limbs clearly separated in silhouette.',
    '1s clean T-pose.',
    'Decisive freezes: commit hard to the climax pose and hold completely still so the 4x4 dither locks solid.',
    'Act in profile or 3/4 so pointing arms and weapons project into empty background, never across the chest.',
    'Multi-track SculptedActor3D freeze-frames or offline runPipeline (DP key picker >= 12 texels/step).',
  ),
  carved_linocut: P(
    '35-50cm hand or 220cm full body.',
    '1s flat open palm (hand) or T-pose (full body).',
    'Coil to the opposite shoulder, whip across frame in < 250ms, lock the follow-through 1 beat.',
    'Cut 45 deg diagonals top-left to bottom-right, across the (x + y) gouge grain.',
    'CapsuleCharacter + moon_greatsword K=8 smear, or HeroHandActor whip-slash.',
  ),
  chiaroscuro_statue: P(
    '45-65cm, lens strictly at eye level, chin level with the floor.',
    '1s relaxed neutral face, both ears visible.',
    'Slow emerging-from-shadow yaw: start 25 deg into shadow, turn 20 deg toward the key while speaking.',
    'Never exceed 30 deg yaw (both eye corners stay tracked); minimal shoulder sway.',
    'PortraitForge 852-tri bust + 8-viseme talk strip, photoLuma 0 for zero-PII marble.',
  ),
  risograph_2ink: P(
    '45-70cm medium-close, hand + face together.',
    '1s open palm + relaxed neutral face.',
    'Bouncy on-twos gestures (snap, wave, chin-rest, brush flick) with 15-20% cartoon overshoot.',
    'Tilt palm or cheek left-to-right so right-facing normals sweep the vermilion drum.',
    'HeroHandActor, PortraitForge or Kitsune-Fude brush prop; +-1px 12fps drum jitter on snares.',
  ),
  sobel_ascii: P(
    '35-55cm chest-to-forehead 9:16; fingertips inside Reels safe margins (8% top, 18% bottom, 6% sides).',
    '1s both hands open, palms to the lens at chest height.',
    'Robotic point-to-point isolations with crisp 0.5s stops.',
    'Splay all 5 fingers with 1-2cm gaps; pass one hand across your face or other hand for cross-plane depth edges.',
    '2-hand HeroHandActor + 468-vertex FaceRig behind the hands (depth FBO Sobel).',
  ),
  quadtree_reticles: P(
    '50-80cm waist-up or 220cm full body.',
    '1s still T-pose or open palms.',
    'Isolations: shoot one index finger to a corner, freeze 0.5s for lock-on, snap head toward it, freeze.',
    'Move one body part at a time; dead stops between bursts.',
    'CapsuleCharacter or HeroHandActor with fingertips 4/8 and eyes tagged partId 4.',
  ),
  causal_datamosh: P(
    '50-150cm medium or full shot.',
    '1s dead-still baseline hold before the drop.',
    'Dead stillness -> < 200ms lateral whip -> 1.0s statue freeze.',
    'Sweep horizontally across 60%+ of frame width under a bright 45 deg front key (zero webcam blur).',
    'Any rig on audioBreakcore (cutOnEveryTransient + shatterAtPeak), 1-Euro beta 0.08.',
  ),
  crt_shadow_mask: P(
    '50-70cm centered TV-anchor framing (face + hands).',
    '1s centered neutral bust.',
    'Classic broadcast rhythm: stylized planar beats, eyebrow pops, visemes, pointing at imaginary on-screen UI.',
    'Face the camera within +-20 deg; never lean so close the subpixel stripes clip the frame.',
    'PortraitForge 8-viseme ticker, CRT_DESK stage prop, or CapsuleCharacter sprites upscaled 4x.',
  ),
  technical_xray_4pass: P(
    '200-280cm full body or 40cm hand close-up.',
    '1s T-pose or flat palm.',
    'Full-range joint torture: deep 130 deg squat, two-handed overhead raise, full 360 deg spin.',
    'Show every joint at its limit so the welded normal sphere rotates with no cut-line.',
    'Full CapsuleCharacter + cloth-sim scarf + HeroHandActor (Gate 4 / Gate 7 showcase).',
  ),
  raymarched_pbr_noir: P(
    '35-50cm hand or 180cm 3/4 hero waist-up.',
    '1s steady open palm.',
    'Pinch tension 1.0s -> explosive snap with a wrist flick -> freeze the splayed hand 2.0s for the bullet-time orbit.',
    'Keep the hand still mid-air during the hold so the 180 deg orbit reads the shards.',
    'HeroHandActor pinch-and-snap Voronoi shatter + glass_shatter_heavy reversible foley.',
  ),
  affine_vertex_wobble: P(
    '220-280cm full body, high-angle CCTV corner tilt.',
    '1s grounded survival-horror T-pose.',
    'Grounded tank-control walks: heavy heel-toe steps over 1.5m, full stop before every 90 deg pivot.',
    'Plant feet fully on each step (foot-contact lock); raise the flashlight/weapon slowly.',
    'Offline runPipeline CapsuleCharacter exported .glb or low-poly PortraitForge, 12-15fps ticks.',
  ),
  comic_halftone_12fps: P(
    '220-300cm full body, lens at hip/knee height looking slightly up.',
    '1s wide-stance comic T-pose.',
    'Snappy on-twos: 15cm anticipation crouch, explode into the pose, freeze 1 full beat.',
    'Never straight-spined: strong C-curve line of action, +25% exaggeration, asymmetric wide stance.',
    'CapsuleCharacter through runPipeline (amplitude 0.45, exaggeration 0.30).',
  ),
  raw_sakuga_impact: P(
    '220-300cm full-body landscape with an extra 25% arm-swing margin.',
    '1s clean full-body sakuga T-pose.',
    'Dead stillness / 0.6s slow coil -> < 200ms max-speed strike (> 6 m/s) -> 1.0s statue freeze.',
    'Coil fully behind the back hip; bright front key so the strike never motion-blurs landmarks.',
    'CapsuleCharacter + moon_greatsword / twin_blades K=8 smears + WHIP_PAN camera.',
  ),
  cad_cutaway: P(
    '40-55cm chest-level hand framing.',
    '1s open palm flat to the lens.',
    'Precision turntable: rotate the wrist 0 -> 45 -> 90 deg with crisp 0.5s pauses at each angle.',
    'Hold thumb and index 6cm apart as if gripping a model; keep orthographic angles exact.',
    'HeroHandActor pinch-rotating a prism_monolith CAD prop, or CapsuleCharacter ortho turnaround.',
  ),
  webcore_mixed_collage: P(
    '40cm tight eye/face crop (pass 1) + 45cm hand-cursor pass (pass 2, overdubbed).',
    '1s chin on a rest, hands flat on the desk.',
    'Uncanny puppet / stop-motion jerks: eye darts left -> right -> lens on piano stabs; double-tap clicks.',
    'Head locked; hand travels in straight point-to-point lines like a pixel cursor.',
    'PortraitForge single-eye crop in CRT_DESK + HeroHandActor Win98 cursor + DOORWAY_PORTAL.',
  ),
  liminal_digicam_monolith: P(
    '250-300cm full body walking away from the lens, or seated 60cm head-sway parallax.',
    '1s back fully turned to the camera, arms loose.',
    'Hypnotic slow-motion walk-away: 3 dreamlike steps at 1.2s per step, zero flourishes.',
    'Back turned the whole take; arms hang at your sides.',
    'Tiny 0.15x CapsuleCharacter on the dirt path into the black DOORWAY_PORTAL, or face[6] +-4cm sway.',
  ),
  sfumato_violet_portal: P(
    '250-300cm full body, hip-height camera.',
    '1s relaxed standing rest pose.',
    'Solitary stillness, then take a full 2.5s to tilt the chin up 20 deg toward the spire.',
    'Back or 3/4 shoulder to camera, shoulders heavy; feet planted (zero-slide lock).',
    'Small CapsuleCharacter + 6x5 Verlet cloak in slow curl wind + VERTIGO_DOLLY_ZOOM.',
  ),
  chalk_stipple_biolum: P(
    '220-280cm full-body 3/4 back view or 45cm hand-trail close-up.',
    '1s two hands stacked at navel height as if resting on a planted sword pommel.',
    'Breathe slowly 2s, then sweep one hand up in an S-curve at ~0.4 m/s.',
    'Weight on the front leg, feet planted; let the glowing trail carry the motion.',
    'CapsuleCharacter + planted moon_greatsword emission, or HeroHandActor fingertip chalk trail.',
  ),
  pointcloud_depth_relight: P(
    '45-75cm seated at eye level in front of the webcam/phone.',
    '1s nose centered at a comfortable viewing posture, one hand open beside the chest.',
    'Smooth window peeks over 2-3s, candle-sweep the index finger at ~0.25 m/s, pinch-snap to dissolve.',
    'Translate head + shoulders +-15cm laterally and 10cm forward (no neck twist); face stays on the screen.',
    'FaceLandmarker nose-bridge [6] drives the off-axis frustum; HeroHandActor index [8] is the torch.',
  ),
  acidwave_liquid_chrome: P(
    '60-90cm chest-up, lens 10 deg below the hands so the floor grid reads under them.',
    '1s cupped palms at sternum height, fingers loosely touching as if holding a warm droplet.',
    'Liquid pour: 2s slow two-hand knead and stretch apart (~15cm), 150ms snap-merge back together, then a 1s hold so the metaballs settle.',
    'Keep both palms tilted 20-30 deg toward the key light so the chrome bands slide; wrists never lock flat.',
    'Dual HeroHandActor driving the T2 metaball cluster (pinch = smooth-union k) + halationBloom on the specular peaks.',
  ),
  kdesign_kinetic_bento: P(
    '45-60cm square-on hand framing, lens dead level with the hands (orthographic poster feel).',
    '1s open palm flat to the lens, fingers together like a grid module.',
    'Modular beats: slide the hand in clean 90 deg moves, 10cm per step, one move per beat with a 0.4s hold on each grid cell.',
    'Only horizontal and vertical hand paths; no diagonals or wrist rolls, so each bento block snaps square.',
    'HeroHandActor index [8] drives the bead-ring jamo and bento cells; Hangul lockup stays static as the poster spine.',
  ),
  dreamscape_sunlit_portal: P(
    '250-320cm full body, camera at waist height looking slightly up through the arch.',
    '1s relaxed standing pose in profile, arms loose, facing the light.',
    'Dream-slow procession: 4 unhurried steps at 1.5s per step toward the arch, then a 2s pause in the sun.',
    'Stay in profile or 3/4 so your cast umbra lies long and readable across the courtyard floor.',
    'Small CapsuleCharacter walking into the keyhole arch + T3 directional shadow mask (crisp sun umbra).',
  ),
  hyperbloom_fluted_halation: P(
    '40-60cm hand close-up against a dark background, light source behind the hand.',
    '1s spread fingers backlit like petals opening.',
    'Long-exposure sweep: slow 3s arc of the hand at ~0.2 m/s so the smear trails stay continuous, then a 1s bloom hold.',
    'Keep the motion mostly horizontal so the streaks run across the fluted ribs instead of along them.',
    'HeroHandActor petal fingers over the peony kit + T2 directionalSmear (lumaThreshold 0.55) and half-pane flutedGlass.',
  ),
  neoswiss_architectural_grid: P(
    '50-70cm chest-up, perfectly level camera, subject on the left third of a 6-column grid.',
    '1s upright posture, shoulders square to the lens, chin level.',
    'Measured architecture: one deliberate move per bar, 90 deg head or arm turns over 0.8s, then a 2s monumental hold.',
    'Shoulders square and spine vertical; every limb angle at 0, 45 or 90 deg so it locks to the hairline grid.',
    'PortraitForge bust on the p1 sculpted heightfield + 90-deg Grotesk lockup; 1-Euro minCutoff 0.8 for stone stillness.',
  ),
  vector_surrealism_totem: P(
    '60-90cm chest-up, centered and symmetrical, lens at eye level.',
    '1s both hands framing the face like a totem mask, eyes wide open.',
    'Puppet-surreal stepping: discrete 12fps-feel poses, 0.6s holds, slow 2s eye-slide left -> right with the head locked.',
    'Perfect left/right symmetry; head locked while only the eyes move, so the watcher eyes stay iconic.',
    'FaceLandmarker eye gaze drives the cobalt watcher eyes; Penrose totem kit stays fixed with 2.5px SDF outlines.',
  ),
  spark_contour_mythic: P(
    '50-80cm medium bust, camera slightly below the brow for a mythic heroic angle.',
    '1s chin raised 10 deg, eyes closed, shoulders relaxed.',
    'Mythic awakening: 3s stillness while the sparks trace the contours, then open the eyes and turn the head 20 deg over 1.5s at the bloom.',
    'Keep the face 3/4 to the lens so the curl ridges and brow catch the spark etch; no fast head jerks.',
    'Founder bust / Penrose totem (p5) + T5 contourReveal with focusRel at the brow; FaceLandmarker blink triggers sparkRevealProgress.',
  ),
  // F33 joins the moment the contracts registry carries it, so profiles always mirror STYLE_CARTRIDGES exactly.
  ...('art_deco_gilded_sunburst' in STYLE_CARTRIDGE_BY_ID
    ? {
        art_deco_gilded_sunburst: P(
          '70-100cm chest-up, dead-centre and perfectly symmetrical, lens at sternum height looking slightly up like a tower facade.',
          '1s statue stance: shoulders square, chin lifted 10 deg, both forearms raised in a symmetric V like fan arches.',
          'Monumental and stepped: one setback per beat, arms rising in 3 locked 0.6s stages, then a 2s gilded hold while the sunburst fans out.',
          'Strict left/right mirror symmetry; elbows and wrists on 30/45/60 deg lines so limbs echo the sunburst rays and chevrons.',
          'p5 bust on a stepped-setback tower + symmetric brass fan arches; 1-Euro minCutoff 0.8 for bronze stillness.',
        ),
      }
    : {}),
};
