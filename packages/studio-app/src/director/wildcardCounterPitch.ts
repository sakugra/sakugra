/**
 * Pre-Flight 12-Frame Motion Micro-Burst Planner & Director's Wildcard Counter-Pitch (`wildcardCounterPitch.ts`).
 *
 * 1. `planMotionMicroBurst(totalFrames, beatFrames)`: selects 12 frames (`3 key beats x 4 consecutive
 *    60fps frames`) for `< 5s` pre-flight motion auditing (catching still-only illusions, shimmer,
 *    and temporal pops before committing to a full multi-minute bake).
 * 2. `buildFaithfulAndWildcardPitches(idea, faithfulCartridgeId, opts)`: pairs Take A (Faithful Execution)
 *    with Take B (Director's Wildcard Counter-Pitch), locking the exact emotional/narrative goal and
 *    canonical subject while unlocking bold architectural scale contrast (`soaring_high_arches`,
 *    `giant_moon_wave_horizon`, `monolithic_raking_void`, `mirror_water_nave`) and medium-harmonious
 *    `cartridgeRoster` pairing.
 */
import {
  CARTRIDGE_ROSTER_ENTRIES,
  STYLE_CARTRIDGES,
  clamp,
  getCartridgeRosterEntry,
  resolveStyleCartridge,
  routeCartridgeForIntent,
  type CinemaCameraMode,
  type RenderIntentKind,
} from '@sakugra/contracts';
import { MIN_NEGATIVE_SPACE_PCT } from './restraintGuard.ts';

export const MICRO_BURST_BEATS = 3;
export const MICRO_BURST_CONSECUTIVE_FRAMES = 4;
export const MICRO_BURST_TOTAL_FRAMES = MICRO_BURST_BEATS * MICRO_BURST_CONSECUTIVE_FRAMES; // 12

export type ArchitecturalScaleMotif =
  | 'soaring_high_arches'
  | 'giant_moon_wave_horizon'
  | 'monolithic_raking_void'
  | 'mirror_water_nave';

export interface MotionMicroBurstWindow {
  readonly beatSlot: 0 | 1 | 2;
  readonly label: 'hook_onset' | 'mid_motion_sweep' | 'climax_impact_settle';
  readonly startFrame: number;
  readonly frames: readonly [number, number, number, number];
  readonly startSec: number;
  readonly endSec: number;
}

export interface MotionMicroBurstPlan {
  readonly totalFrames: number;
  readonly fps: number;
  readonly selectedFrameCount: number;
  readonly frameIndices: readonly number[];
  readonly bursts: readonly [MotionMicroBurstWindow, MotionMicroBurstWindow, MotionMicroBurstWindow];
  readonly estimatedPreFlightSec: number;
  readonly bakeSpeedupFactor: number;
}

export interface WildcardPitchOptions {
  readonly subject?: string;
  readonly emotionalGoal?: string;
  readonly narrativeGoal?: string;
  readonly renderIntent?: RenderIntentKind;
  readonly preferredScaleMotif?: ArchitecturalScaleMotif;
  readonly totalFrames?: number;
  readonly beatFrames?: readonly number[];
  readonly fps?: number;
  readonly allowRawOverride?: boolean;
}

export interface DirectedShotPitch {
  readonly takeId: 'take_a_faithful' | 'take_b_wildcard';
  readonly title: string;
  readonly emotionalGoal: string;
  readonly narrativeGoal: string;
  readonly canonicalSubject: string;
  readonly heroCartridgeId: string;
  readonly heroShortCode: string;
  readonly accentOpticIds: readonly string[];
  readonly cameraMode: CinemaCameraMode;
  readonly scaleMotif: ArchitecturalScaleMotif | 'canonical_medium_framing';
  readonly subjectScreenHeightFrac: number;
  readonly negativeSpaceTargetPct: number;
  readonly holdBeatFrames: number;
  readonly stagingDirective: string;
  readonly lightingDirective: string;
  readonly rosterAdjustedReason?: string;
  readonly paramOverrides: Readonly<Record<string, number | string | boolean>>;
}

export interface FaithfulAndWildcardPitchPair {
  readonly idea: string;
  readonly renderIntent: RenderIntentKind;
  readonly lockedGoals: {
    readonly emotionalGoal: string;
    readonly narrativeGoal: string;
    readonly canonicalSubject: string;
  };
  readonly takeA: DirectedShotPitch;
  readonly takeB: DirectedShotPitch;
  readonly whyWildcardBreaksCreativeBlock: string;
  readonly preFlightMicroBurst: MotionMicroBurstPlan;
}

function round3(v: number): number {
  return Math.round(v * 1000) / 1000;
}

/**
 * Select `12` frames (`3 key beats x 4 consecutive 60fps frames`) across `[0 .. totalFrames-1]`
 * for `< 5s` pre-flight temporal & optical-flow verification before full render commitment.
 */
export function planMotionMicroBurst(
  totalFrames: number,
  beatFrames: readonly number[] = [],
  opts: { readonly fps?: number; readonly perFrameRenderMs?: number } = {},
): MotionMicroBurstPlan {
  const fps = Math.max(12, opts.fps ?? 60);
  const safeTotal = Math.max(4, Math.floor(totalFrames));
  const maxStart = Math.max(0, safeTotal - MICRO_BURST_CONSECUTIVE_FRAMES);

  // Canonical narrative anchors: opening hook (~8%), mid sweep (~44%), S0 climax (~72%)
  const fallbackAnchors = [
    Math.round(safeTotal * 0.08),
    Math.round(safeTotal * 0.44),
    Math.round(safeTotal * 0.72),
  ];

  const requestedStarts: number[] = [];
  for (const bf of beatFrames) {
    if (!Number.isFinite(bf)) continue;
    const clamped = clamp(Math.round(bf), 0, maxStart);
    if (requestedStarts.every((prev) => Math.abs(prev - clamped) >= MICRO_BURST_CONSECUTIVE_FRAMES)) {
      requestedStarts.push(clamped);
    }
  }

  // If > 3 explicit beats were supplied, pick earliest hook, middle motion beat, and climax beat
  let chosen: number[];
  if (requestedStarts.length > 3) {
    const sortedReq = [...requestedStarts].sort((a, b) => a - b);
    chosen = [
      sortedReq[0],
      sortedReq[Math.floor(sortedReq.length / 2)],
      sortedReq[sortedReq.length - 1],
    ];
  } else {
    chosen = [...requestedStarts];
    for (const anchor of fallbackAnchors) {
      if (chosen.length >= 3) break;
      const cand = clamp(anchor, 0, maxStart);
      if (chosen.every((prev) => Math.abs(prev - cand) >= MICRO_BURST_CONSECUTIVE_FRAMES)) {
        chosen.push(cand);
      }
    }
    // Guarantee 3 entries even on tight timelines
    while (chosen.length < 3) {
      chosen.push(clamp(chosen.length * MICRO_BURST_CONSECUTIVE_FRAMES, 0, maxStart));
    }
  }

  chosen.sort((a, b) => a - b);

  // Resolve any 4-frame window overlap whenever `safeTotal >= 12`
  if (safeTotal >= MICRO_BURST_TOTAL_FRAMES) {
    // Forward push
    for (let i = 1; i < 3; i++) {
      if (chosen[i] < chosen[i - 1] + MICRO_BURST_CONSECUTIVE_FRAMES) {
        chosen[i] = chosen[i - 1] + MICRO_BURST_CONSECUTIVE_FRAMES;
      }
    }
    // Backward clamp from end
    if (chosen[2] > maxStart) chosen[2] = maxStart;
    for (let i = 1; i >= 0; i--) {
      if (chosen[i] > chosen[i + 1] - MICRO_BURST_CONSECUTIVE_FRAMES) {
        chosen[i] = Math.max(0, chosen[i + 1] - MICRO_BURST_CONSECUTIVE_FRAMES);
      }
    }
  }

  const labels: readonly MotionMicroBurstWindow['label'][] = [
    'hook_onset',
    'mid_motion_sweep',
    'climax_impact_settle',
  ];

  const windows = chosen.slice(0, 3).map((start, idx): MotionMicroBurstWindow => {
    const f0 = clamp(start, 0, safeTotal - 1);
    const f1 = clamp(start + 1, 0, safeTotal - 1);
    const f2 = clamp(start + 2, 0, safeTotal - 1);
    const f3 = clamp(start + 3, 0, safeTotal - 1);
    return {
      beatSlot: idx as 0 | 1 | 2,
      label: labels[idx],
      startFrame: f0,
      frames: [f0, f1, f2, f3],
      startSec: round3(f0 / fps),
      endSec: round3((f3 + 1) / fps),
    };
  }) as unknown as readonly [MotionMicroBurstWindow, MotionMicroBurstWindow, MotionMicroBurstWindow];

  const frameIndices = windows.flatMap((w) => w.frames);
  const perFrameMs = clamp(opts.perFrameRenderMs ?? 280, 15, 390);
  const estimatedPreFlightSec = round3(Math.min(4.8, (frameIndices.length * perFrameMs) / 1000));
  const bakeSpeedupFactor = round3(safeTotal / Math.max(1, frameIndices.length));

  return {
    totalFrames: safeTotal,
    fps,
    selectedFrameCount: frameIndices.length,
    frameIndices,
    bursts: windows,
    estimatedPreFlightSec,
    bakeSpeedupFactor,
  };
}

function inferRenderIntent(idea: string, explicit?: RenderIntentKind): RenderIntentKind {
  if (explicit) return explicit;
  const norm = idea.toLowerCase();
  if (/\b(poster|print|still|cover|card|handbill|zine)\b/.test(norm)) return 'still_poster';
  if (/\b(web|hero section|landing page|interactive|ui)\b/.test(norm)) return 'web_hero';
  return 'motion_60fps';
}

function inferCanonicalSubject(idea: string, explicit?: string): string {
  if (explicit && explicit.trim()) return explicit.trim();
  const norm = idea.toLowerCase();
  const known: readonly [RegExp, string][] = [
    [/\b(bust|statue|portrait|sculpt)\b/, 'sculpted_portrait_bust'],
    [/\b(car|coupe|automobile|driver)\b/, 'gt_automobile_coupe'],
    [/\b(fox|kitsune|wolf)\b/, 'ink_spirit_fox'],
    [/\b(sword|blade|warrior|knight|duelist)\b/, 'lone_blade_figure'],
    [/\b(cathedral|arch|temple|tower|spire)\b/, 'monolithic_sanctuary_walker'],
    [/\b(ocean|sea|ship|wave|lighthouse)\b/, 'maritime_watcher'],
  ];
  for (const [re, subj] of known) {
    if (re.test(norm)) return subj;
  }
  const words = idea
    .trim()
    .replace(/[^A-Za-z0-9\s_-]+/g, '')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !/^(the|and|with|into|under|over|from|that|this)$/i.test(w));
  return words.slice(0, 3).join('_').toLowerCase() || 'lone_silhouette_subject';
}

function inferEmotionalAndNarrativeGoals(
  idea: string,
  opts: WildcardPitchOptions,
): { emotionalGoal: string; narrativeGoal: string } {
  const norm = idea.toLowerCase();
  let emotionalGoal = opts.emotionalGoal?.trim() ?? '';
  if (!emotionalGoal) {
    if (/\b(quiet|lonely|solitude|memory|grief|mist|archive|sunken)\b/.test(norm)) {
      emotionalGoal = 'Reverent solitude & liminal awe';
    } else if (/\b(slash|impact|storm|fast|duel|shatter|strike)\b/.test(norm)) {
      emotionalGoal = 'Compressed tension releasing into razor impact';
    } else if (/\b(noir|rain|shadow|mystery|detective|night)\b/.test(norm)) {
      emotionalGoal = 'Noir suspense & velvet tenebrist mystery';
    } else {
      emotionalGoal = 'Monumental clarity & tactile craft presence';
    }
  }

  const trimmedIdea = idea.trim().replace(/\s+/g, ' ');
  const narrativeGoal =
    opts.narrativeGoal?.trim() ||
    (trimmedIdea.length > 0
      ? `Deliver the core story beat of "${trimmedIdea.slice(0, 96)}" with unmistakable silhouette readability.`
      : 'Anchor the hero silhouette across a clear onset, sweep, and 4-frame climax settle.');

  return { emotionalGoal, narrativeGoal };
}

const SCALE_MOTIF_SPECS: Readonly<
  Record<
    ArchitecturalScaleMotif,
    {
      readonly cameraMode: CinemaCameraMode;
      readonly subjectHeightFrac: number;
      readonly negativeSpacePct: number;
      readonly staging: (subject: string) => string;
      readonly lighting: string;
      readonly preferredMotionHeroes: readonly string[];
      readonly preferredStillHeroes: readonly string[];
      readonly params: Readonly<Record<string, number | string | boolean>>;
    }
  >
> = {
  soaring_high_arches: {
    cameraMode: 'SPLINE_DOLLY',
    subjectHeightFrac: 0.16,
    negativeSpacePct: 42,
    staging: (s) =>
      `Stage "${s}" at 16% screen height beneath soaring 28m vaulted colonnade arches so architectural verticals frame the motion vector.`,
    lighting: 'Single high clerestory shaft cutting diagonal dust-mist across deep umbra stone.',
    preferredMotionHeroes: ['sfumato_violet_portal', 'dreamscape_sunlit_portal', 'dore_engraving'],
    preferredStillHeroes: ['neoswiss_architectural_grid', 'art_deco_gilded_sunburst', 'dore_engraving'],
    params: { cameraFovDeg: 34, archScaleMultiplier: 4.2, negativeSpaceFloorPct: 42 },
  },
  giant_moon_wave_horizon: {
    cameraMode: 'VERTIGO_DOLLY_ZOOM',
    subjectHeightFrac: 0.14,
    negativeSpacePct: 46,
    staging: (s) =>
      `Pull back to an ultra-telephoto horizon placing "${s}" as a razor dark counterchange silhouette against a colossal celestial disc / cresting wave wall.`,
    lighting: 'Pure 1-key rim counterchange against luminous horizon stock (#F7F3EA) with zero muddy midtone fill.',
    preferredMotionHeroes: ['dore_engraving', 'chiaroscuro_statue', 'vector_surrealism_totem'],
    preferredStillHeroes: ['carved_linocut', 'maritime_1bit_stipple', 'risograph_2ink'],
    params: { cameraFovDeg: 22, backdropScaleMultiplier: 5.5, lostEdgeRatio: 0.84 },
  },
  monolithic_raking_void: {
    cameraMode: 'BULLET_TIME_ORBIT',
    subjectHeightFrac: 0.2,
    negativeSpacePct: 48,
    staging: (s) =>
      `Isolate "${s}" inside an obsidian architectural threshold monolith where 48% open void amplifies every millimeter of gesture.`,
    lighting: '158-deg raking basaltgrazing key + 60-200ms pre-impact visual stillness.',
    preferredMotionHeroes: ['raymarched_pbr_noir', 'pointcloud_depth_relight', 'chiaroscuro_statue'],
    preferredStillHeroes: ['art_deco_gilded_sunburst', 'cad_cutaway', 'risograph_2ink'],
    params: { ambientFill: 0.04, keyLightAzimuthDeg: 158, negativeSpaceFloorPct: 48 },
  },
  mirror_water_nave: {
    cameraMode: 'SPLINE_DOLLY',
    subjectHeightFrac: 0.18,
    negativeSpacePct: 40,
    staging: (s) =>
      `Flood the floor plane with 2cm black mirror water doubling "${s}" vertically along a sunken symmetry axis.`,
    lighting: 'Low grazing reflection caustics with calm upper negative space and a 4-frame ripple settle.',
    preferredMotionHeroes: ['sfumato_violet_portal', 'raymarched_pbr_noir', 'cybersigil_chrome'],
    preferredStillHeroes: ['risograph_2ink', 'maritime_1bit_stipple', 'kdesign_kinetic_bento'],
    params: { mirrorPlaneReflectivity: 0.88, waterRippleDamping: 0.92, negativeSpaceFloorPct: 40 },
  },
};

function selectWildcardScaleMotif(idea: string, preferred?: ArchitecturalScaleMotif): ArchitecturalScaleMotif {
  if (preferred) return preferred;
  const norm = idea.toLowerCase();
  if (/\b(ocean|sea|moon|sun|sky|wave|horizon|ship)\b/.test(norm)) return 'giant_moon_wave_horizon';
  if (/\b(rain|water|mirror|sunken|lake|reflection|memory)\b/.test(norm)) return 'mirror_water_nave';
  if (/\b(noir|dark|void|blade|monolith|cyber|laser)\b/.test(norm)) return 'monolithic_raking_void';
  return 'soaring_high_arches';
}

function selectHarmoniousWildcardCartridge(
  faithfulHeroId: string,
  intent: RenderIntentKind,
  motif: ArchitecturalScaleMotif,
): { heroId: string; accentIds: readonly string[] } {
  const spec = SCALE_MOTIF_SPECS[motif];
  const pool =
    intent === 'motion_60fps' ? spec.preferredMotionHeroes : spec.preferredStillHeroes;

  let heroId = pool.find((id) => id !== faithfulHeroId) ?? '';
  if (!heroId) {
    const activeFallbacks = CARTRIDGE_ROSTER_ENTRIES.filter(
      (e) =>
        e.activeInDefaultPicker &&
        e.id !== faithfulHeroId &&
        (intent === 'motion_60fps'
          ? e.rosterTier === 'tier_a_hero_motion'
          : e.rosterTier === 'tier_b_still_web' || e.rosterTier === 'tier_a_hero_motion'),
    );
    heroId = activeFallbacks[0]?.id ?? 'sfumato_violet_portal';
  }

  // Pair at most 1 medium-harmonious Tier-C optic accent matching `recommendedPairId === heroId`
  const matchingAccent = CARTRIDGE_ROSTER_ENTRIES.find(
    (e) => e.rosterTier === 'tier_c_optic_accent' && e.recommendedPairId === heroId,
  );
  return {
    heroId,
    accentIds: matchingAccent ? [matchingAccent.id] : [],
  };
}

/**
 * Generate **Take A (Faithful Execution)** alongside **Take B (Director's Wildcard Counter-Pitch)**:
 * locks the exact emotional/narrative goal & canonical subject while unlocking bold architectural
 * scale contrast and medium-harmonious `cartridgeRoster` pairing.
 */
export function buildFaithfulAndWildcardPitches(
  idea: string,
  faithfulCartridgeId: string,
  opts: WildcardPitchOptions = {},
): FaithfulAndWildcardPitchPair {
  const renderIntent = inferRenderIntent(idea, opts.renderIntent);
  const canonicalSubject = inferCanonicalSubject(idea, opts.subject);
  const { emotionalGoal, narrativeGoal } = inferEmotionalAndNarrativeGoals(idea, opts);

  // Take A: Faithful Execution routed through the 4-tier medium suitability guard
  const routedA = routeCartridgeForIntent(faithfulCartridgeId, renderIntent, {
    allowRawOverride: opts.allowRawOverride,
  });
  const cartA =
    resolveStyleCartridge(routedA.effectiveId) ??
    resolveStyleCartridge('dore_engraving') ??
    STYLE_CARTRIDGES[0];
  const accentA: string[] = [];
  if (routedA.accentOpticId) {
    accentA.push(routedA.accentOpticId);
  } else {
    const entryA = getCartridgeRosterEntry(cartA.id);
    if (entryA?.recommendedPairId) {
      const pairEntry = getCartridgeRosterEntry(entryA.recommendedPairId);
      if (pairEntry?.rosterTier === 'tier_c_optic_accent') {
        accentA.push(pairEntry.id);
      }
    }
  }

  const takeA: DirectedShotPitch = {
    takeId: 'take_a_faithful',
    title: `Take A · Faithful Execution (${cartA.shortCode} ${cartA.title})`,
    emotionalGoal,
    narrativeGoal,
    canonicalSubject,
    heroCartridgeId: cartA.id,
    heroShortCode: cartA.shortCode,
    accentOpticIds: accentA.slice(0, 1),
    cameraMode: renderIntent === 'still_poster' ? 'STATIC' : 'SPLINE_DOLLY',
    scaleMotif: 'canonical_medium_framing',
    subjectScreenHeightFrac: 0.52,
    negativeSpaceTargetPct: Math.max(MIN_NEGATIVE_SPACE_PCT, 26),
    holdBeatFrames: 4,
    stagingDirective: `Frame "${canonicalSubject}" at clean medium-hero scale (52% height) with >= 26% open breathing room and a 4-frame climax settle hold.`,
    lightingDirective: 'Single deliberate directional key light with crisp focal umbra separation.',
    ...(routedA.rerouted && routedA.reason ? { rosterAdjustedReason: routedA.reason } : {}),
    paramOverrides: {
      negativeSpaceFloorPct: 26,
      holdBeatFrames: 4,
    },
  };

  // Take B: Director's Wildcard Counter-Pitch (same subject + emotional/narrative goal, extreme scale contrast!)
  const motif = selectWildcardScaleMotif(idea, opts.preferredScaleMotif);
  const motifSpec = SCALE_MOTIF_SPECS[motif];
  const wildcardPick = selectHarmoniousWildcardCartridge(cartA.id, renderIntent, motif);
  const cartB =
    resolveStyleCartridge(wildcardPick.heroId) ??
    resolveStyleCartridge('sfumato_violet_portal') ??
    STYLE_CARTRIDGES[0];

  const takeB: DirectedShotPitch = {
    takeId: 'take_b_wildcard',
    title: `Take B · Director's Wildcard Counter-Pitch (${cartB.shortCode} + ${motif})`,
    emotionalGoal,
    narrativeGoal,
    canonicalSubject,
    heroCartridgeId: cartB.id,
    heroShortCode: cartB.shortCode,
    accentOpticIds: wildcardPick.accentIds.slice(0, 1),
    cameraMode: renderIntent === 'still_poster' ? 'STATIC' : motifSpec.cameraMode,
    scaleMotif: motif,
    subjectScreenHeightFrac: motifSpec.subjectHeightFrac,
    negativeSpaceTargetPct: Math.max(MIN_NEGATIVE_SPACE_PCT, motifSpec.negativeSpacePct),
    holdBeatFrames: 4,
    stagingDirective: motifSpec.staging(canonicalSubject),
    lightingDirective: motifSpec.lighting,
    paramOverrides: {
      ...motifSpec.params,
      holdBeatFrames: 4,
    },
  };

  const preFlightMicroBurst = planMotionMicroBurst(
    opts.totalFrames ?? 240,
    opts.beatFrames ?? [],
    { fps: opts.fps ?? 60 },
  );

  const whyWildcardBreaksCreativeBlock =
    `Locks "${canonicalSubject}" and "${emotionalGoal}" while replacing expected 52%-height medium framing (${cartA.shortCode}) ` +
    `with ${Math.round(motifSpec.subjectHeightFrac * 100)}%-height ${motif} scale contrast in ${cartB.shortCode} (${motifSpec.negativeSpacePct}% negative space), ` +
    `turning literal staging into a memorable monumental silhouette.`;

  return {
    idea,
    renderIntent,
    lockedGoals: {
      emotionalGoal,
      narrativeGoal,
      canonicalSubject,
    },
    takeA,
    takeB,
    whyWildcardBreaksCreativeBlock,
    preFlightMicroBurst,
  };
}
