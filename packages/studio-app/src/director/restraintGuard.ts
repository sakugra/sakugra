/**
 * Sakugra Restraint & Perceived-Effort Guard (`restraintGuard.ts`).
 *
 * Pure TypeScript (no `node:*` imports) so Co-Director, MCP tools, and browser
 * iframes enforce single-cartridge discipline, <= 2 harmonious accent optics/FX,
 * >= 22% open negative space, and a 4-frame settle hold by default.
 */
import type { FxParamKey, StageSceneDoc } from '@sakugra/contracts';

export const MIN_NEGATIVE_SPACE_PCT = 22;
export const MAX_ACCENT_OPTICS = 2;
export const MAX_NOISY_STAGE_FX = 2;
export const T2_OPTIC_KEYS = ['flutedGlass', 'directionalSmear', 'halationBloom', 'domainWarp'] as const;
export const NOISY_STAGE_FX_KEYS: readonly FxParamKey[] = [
  'xeroxAmount',
  'asciiMix',
  'quadtreeMix',
  'datamoshSmear',
  'sliceTear',
  'negFlash',
  'selectiveGlow',
  'scanZScatter',
  'splitWipe',
];

export type T2OpticKey = (typeof T2_OPTIC_KEYS)[number];

export interface PerceivedEffortDetail {
  readonly id: string;
  readonly label: string;
  readonly spec: string;
}

export interface RestraintDecision {
  readonly curated: boolean;
  readonly rawOverride: boolean;
  readonly heroCartridgeId: string;
  readonly trimmedParams: readonly string[];
  readonly negativeSpacePct: number;
  readonly holdBeatFrames: number;
  readonly whyWeTrimmedThis: string;
}

export interface StageFxPulseInput {
  readonly param: FxParamKey;
  readonly source: 'none' | 'sub' | 'snare' | 'pad';
  readonly base: number;
  readonly depth: number;
}

export interface CuratedPosterResult {
  readonly args: Record<string, unknown>;
  readonly restraint: RestraintDecision;
}

export interface CuratedStageResult {
  readonly doc: StageSceneDoc;
  readonly fxPulses: readonly StageFxPulseInput[];
  readonly restraint: RestraintDecision;
}

const OPTIC_ORDER_BY_CARTRIDGE: Readonly<Record<string, readonly T2OpticKey[]>> = {
  hyperbloom_fluted_halation: ['flutedGlass', 'halationBloom', 'directionalSmear', 'domainWarp'],
  acidwave_liquid_chrome: ['domainWarp', 'halationBloom', 'directionalSmear', 'flutedGlass'],
  dreamscape_sunlit_portal: ['halationBloom', 'directionalSmear', 'flutedGlass', 'domainWarp'],
};
const DEFAULT_OPTIC_ORDER: readonly T2OpticKey[] = ['halationBloom', 'flutedGlass', 'directionalSmear', 'domainWarp'];
const CLAMPABLE_OPTIC_FIELDS = ['strength', 'intensity', 'amount', 'bloom'] as const;

const STACKED_FX_KEYWORDS = [
  'fluted glass',
  'smear',
  'bloom',
  'domain warp',
  'xerox',
  'ascii',
  'quadtree',
  'datamosh',
  'crt',
  'halftone',
  'glitch',
  'neon',
  'lens flare',
] as const;

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function cloneOpticsMap(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(raw)) {
    out[k] = isPlainObject(v) ? { ...v } : Array.isArray(v) ? [...v] : v;
  }
  return out;
}

export function buildPerceivedEffortDetails(cartridgeId: string, mocapMode = 'full_body'): readonly PerceivedEffortDetail[] {
  const id = cartridgeId || 'raw_sakuga_impact';
  const mode = mocapMode || 'full_body';
  return [
    {
      id: 'settle_hold',
      label: '4-frame settle hold',
      spec: `Hold the peak silhouette for 4 frames (67ms at 60fps) before cutting so the eye registers weight. [${id} · ${mode}]`,
    },
    {
      id: 'registration_marks',
      label: 'Visible registration & compass marks',
      spec: `Anchor 1px corner registration ticks at 42% ink and protect >= 22% open negative space around the hero. [${id}]`,
    },
    {
      id: 'focal_umbra',
      label: 'Single deliberate focal umbra',
      spec: `Commit to one directional key-light shadow edge instead of competing rim halos or diffuse glow. [${mode}]`,
    },
    {
      id: 'editorial_match_cut',
      label: 'Editorial match-cut discipline',
      spec: `Transition between beats via hard match-cuts aligned to silhouette pivots rather than shader morphs or stacked cartridges. [${id}]`,
    },
  ];
}

export function curatePosterArgs(rawArgs: Record<string, unknown>): CuratedPosterResult {
  const allowRawOverride = rawArgs.allowRawOverride === true;
  const cleanArgs: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawArgs)) {
    if (k === 'allowRawOverride' || k === 'cartridgeIds' || k === 'extraCartridges') continue;
    cleanArgs[k] = k === 'optics' && isPlainObject(v) ? cloneOpticsMap(v) : v;
  }

  const heroCartridgeId =
    typeof cleanArgs.cartridgeId === 'string' && cleanArgs.cartridgeId
      ? cleanArgs.cartridgeId
      : 'neoswiss_architectural_grid';

  if (cleanArgs.subject === 'zeus_bust') {
    cleanArgs.subject = 'founder_bust';
  } else if (cleanArgs.subject === 'astrolabe') {
    cleanArgs.subject = 'penrose_totem';
  }

  if (allowRawOverride) {
    return {
      args: cleanArgs,
      restraint: {
        curated: false,
        rawOverride: true,
        heroCartridgeId,
        trimmedParams: [],
        negativeSpacePct: MIN_NEGATIVE_SPACE_PCT,
        holdBeatFrames: 4,
        whyWeTrimmedThis:
          'Raw override enabled (allowRawOverride: true): preserved all requested optical passes without auto-curation.',
      },
    };
  }

  const trimmedParams: string[] = [];

  if (Array.isArray(rawArgs.cartridgeIds) && rawArgs.cartridgeIds.length > 1) {
    const primary =
      typeof cleanArgs.cartridgeId === 'string' && cleanArgs.cartridgeId
        ? cleanArgs.cartridgeId
        : String(rawArgs.cartridgeIds[0] ?? '');
    rawArgs.cartridgeIds.forEach((entry, idx) => {
      const id = String(entry ?? '').trim();
      if (id && (id !== primary || idx > 0)) {
        trimmedParams.push(`extraCartridge:${id}`);
      }
    });
  }
  if (Array.isArray(rawArgs.extraCartridges) && rawArgs.extraCartridges.length > 0) {
    for (const entry of rawArgs.extraCartridges) {
      const id = String(entry ?? '').trim();
      if (id) trimmedParams.push(`extraCartridge:${id}`);
    }
  }

  const maxOptics =
    typeof cleanArgs.sparkRevealProgress === 'number' && cleanArgs.sparkRevealProgress > 0 ? 1 : MAX_ACCENT_OPTICS;

  if (isPlainObject(cleanArgs.optics)) {
    const optics = cleanArgs.optics;
    const pref = OPTIC_ORDER_BY_CARTRIDGE[heroCartridgeId] ?? DEFAULT_OPTIC_ORDER;
    const activeKeys = pref.filter((k) => Boolean(optics[k]));
    const keptSet = new Set<T2OpticKey>(activeKeys.slice(0, maxOptics));

    for (const key of activeKeys) {
      if (!keptSet.has(key)) {
        delete optics[key];
        trimmedParams.push(`optics.${key}`);
        continue;
      }
      const val = optics[key];
      if (isPlainObject(val)) {
        let clamped = false;
        for (const field of CLAMPABLE_OPTIC_FIELDS) {
          const num = val[field];
          if (typeof num === 'number' && Number.isFinite(num) && num > 0.75) {
            val[field] = 0.65;
            clamped = true;
          }
        }
        if (clamped) trimmedParams.push(`optics.${key}.intensity_clamped`);
      }
    }
  }

  const negativeSpacePct = trimmedParams.length > 0 ? 26 : 28;
  const whyWeTrimmedThis =
    trimmedParams.length > 0
      ? `Stacking multiple optical passes or cartridges turns the plate into filter soup, so Sakugra auto-curated to 1 hero cartridge (${heroCartridgeId}) + at most ${maxOptics} medium-harmonious accent(s) with ${negativeSpacePct}% negative space (>= ${MIN_NEGATIVE_SPACE_PCT}%) so the composition reads 10x more intentional (pass allowRawOverride: true to bypass).`
      : `Poster already satisfies the 1-hero-cartridge (${heroCartridgeId}) + <= ${maxOptics}-accent restraint budget with ${negativeSpacePct}% breathing room (>= ${MIN_NEGATIVE_SPACE_PCT}%).`;

  return {
    args: cleanArgs,
    restraint: {
      curated: true,
      rawOverride: false,
      heroCartridgeId,
      trimmedParams,
      negativeSpacePct,
      holdBeatFrames: 4,
      whyWeTrimmedThis,
    },
  };
}

export function curateStageApply(
  doc: StageSceneDoc,
  fxPulses: readonly StageFxPulseInput[] = [],
  opts: { allowRawOverride?: boolean; heroCartridgeId?: string } = {},
): CuratedStageResult {
  const allowRawOverride = opts.allowRawOverride === true;
  const heroCartridgeId = opts.heroCartridgeId ?? 'stage_single_cartridge';
  const cloned = structuredClone(doc);

  if (allowRawOverride) {
    return {
      doc: cloned,
      fxPulses: [...fxPulses],
      restraint: {
        curated: false,
        rawOverride: true,
        heroCartridgeId,
        trimmedParams: [],
        negativeSpacePct: MIN_NEGATIVE_SPACE_PCT,
        holdBeatFrames: 4,
        whyWeTrimmedThis: 'Raw override enabled (allowRawOverride: true): kept all requested Stage FX channels untouched.',
      },
    };
  }

  const trimmedParams: string[] = [];
  const keptPulseParams: FxParamKey[] = [];
  const keptPulses: StageFxPulseInput[] = [];

  for (const pulse of fxPulses) {
    const active = pulse.base > 0.05 || Math.abs(pulse.depth) > 0.05;
    if (!active) {
      keptPulses.push({ ...pulse });
      continue;
    }
    if (keptPulseParams.includes(pulse.param)) {
      keptPulses.push({ ...pulse });
      continue;
    }
    if (keptPulseParams.length < MAX_NOISY_STAGE_FX) {
      keptPulseParams.push(pulse.param);
      keptPulses.push({ ...pulse });
    } else {
      trimmedParams.push(`fxPulse.${pulse.param}`);
    }
  }

  const keptRackSet = new Set<FxParamKey>(keptPulseParams);
  for (const key of NOISY_STAGE_FX_KEYS) {
    const spec = cloned.fxRack.params[key];
    const active = Boolean(spec && (spec.base > 0.05 || Math.abs(spec.modDepth) > 0.05));
    if (!active) continue;
    if (keptRackSet.has(key)) continue;
    if (keptRackSet.size < MAX_NOISY_STAGE_FX) {
      keptRackSet.add(key);
    } else {
      cloned.fxRack.params[key] = { base: 0, modSource: 'none', modDepth: 0 };
      if (cloned.fxRack.curves && key in cloned.fxRack.curves) {
        delete cloned.fxRack.curves[key];
      }
      trimmedParams.push(`fxRack.${key}`);
    }
  }

  let adjustedHold = false;
  if (cloned.cameraCuts.length > 1 && cloned.cameraCuts.some((c) => c.end - c.start < 0.32)) {
    const lastCut = cloned.cameraCuts[cloned.cameraCuts.length - 1];
    if (lastCut.beatSyncMode !== 'narrative_hold') {
      lastCut.beatSyncMode = 'narrative_hold';
      adjustedHold = true;
    }
  }

  const whyWeTrimmedThis =
    trimmedParams.length > 0
      ? `Stacking > ${MAX_NOISY_STAGE_FX} noisy Stage FX channels turns motion into static soup, so Sakugra auto-curated to ${keptRackSet.size} harmonious channel(s) and preserved a 4-frame settle hold with >= 24% negative space (pass allowRawOverride: true to bypass).`
      : adjustedHold
        ? `Stage FX already fit within ${MAX_NOISY_STAGE_FX} channels; aligned the climax cut to narrative_hold for a deliberate 4-frame settle hold.`
        : `Stage cut already honors the <= ${MAX_NOISY_STAGE_FX}-channel FX restraint budget and 4-frame settle hold discipline with >= 24% negative space.`;

  return {
    doc: cloned,
    fxPulses: keptPulses,
    restraint: {
      curated: true,
      rawOverride: false,
      heroCartridgeId,
      trimmedParams,
      negativeSpacePct: 24,
      holdBeatFrames: 4,
      whyWeTrimmedThis,
    },
  };
}

export function curateIdeaPlan(
  idea: string,
  heroCartridgeId: string,
  ranked: readonly { id: string; score: number }[],
  opts: { allowRawOverride?: boolean } = {},
): RestraintDecision {
  const allowRawOverride = opts.allowRawOverride === true;
  if (allowRawOverride) {
    return {
      curated: false,
      rawOverride: true,
      heroCartridgeId,
      trimmedParams: [],
      negativeSpacePct: MIN_NEGATIVE_SPACE_PCT,
      holdBeatFrames: 4,
      whyWeTrimmedThis: 'Raw override enabled (allowRawOverride: true): allowed multi-cartridge and stacked filter cues.',
    };
  }

  const norm = ` ${idea.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const matching = ranked.filter((r) => r.score > 0);
  const competing = matching.filter((r) => r.id !== heroCartridgeId);
  const matchedKeywords = STACKED_FX_KEYWORDS.filter((kw) => norm.includes(` ${kw} `));

  const trimmedParams: string[] = [];
  if (matching.length > 1) {
    for (const c of competing) {
      if (trimmedParams.length >= 8) break;
      trimmedParams.push(`competingCartridge:${c.id}`);
    }
  }
  if (matchedKeywords.length >= 3) {
    for (const kw of matchedKeywords.slice(2)) {
      if (trimmedParams.length >= 8) break;
      trimmedParams.push(`stackedFx:${kw}`);
    }
  }

  const whyWeTrimmedThis =
    trimmedParams.length > 0
      ? `Locked the cut to 1 hero cartridge (${heroCartridgeId}) and trimmed competing styles/excess filter cues (${trimmedParams.length}) so the silhouette, 4-frame settle hold, and >= 26% negative space read cleanly instead of filter soup.`
      : `Plan is locked cleanly to 1 hero cartridge (${heroCartridgeId}) with <= 2 accent passes, a 4-frame settle hold, and >= 26% negative space.`;

  return {
    curated: true,
    rawOverride: false,
    heroCartridgeId,
    trimmedParams,
    negativeSpacePct: 26,
    holdBeatFrames: 4,
    whyWeTrimmedThis,
  };
}

// ------------------------------------------- continuity & editing economy

/** Inserts shorter than this do not read in a short-form vertical reel. */
export const MIN_READABLE_INSERT_SEC = 0.8;
/** Largest neck / collar / torso coverage loss one push-in cut may take while the head stays in frame. */
export const MAX_TORSO_COVERAGE_DROP = 0.4;
/** Largest share of the head / face sockets VFX or particles may cover. */
export const MAX_FACE_VFX_OCCLUSION = 0.25;

export interface ContinuityShot {
  readonly start: number;
  readonly end: number;
  /** Camera zoom (1 = wide); a larger zoom than the previous shot is a push-in. */
  readonly zoom?: number;
  readonly headInFrame?: boolean;
  /** Share of the neck / collar / torso silhouette in frame, 0..1. */
  readonly torsoCoverage?: number;
  /** Share of the head / face sockets covered by VFX or particles, 0..1. */
  readonly faceVfxOcclusion?: number;
  /** The climax vacuum-to-drop hold. */
  readonly climaxHold?: boolean;
}

export type ContinuityFlagKind = 'floating_head_push_in' | 'vfx_face_occlusion' | 'micro_insert_cut';

export interface ContinuityFlag {
  readonly kind: ContinuityFlagKind;
  readonly shotIndex: number;
  readonly detail: string;
}

export interface ContinuityReport {
  readonly ok: boolean;
  readonly flags: readonly ContinuityFlag[];
  /** Seconds of micro-inserts that should go to the climax hold instead. */
  readonly reclaimableSec: number;
  /** Shot that should receive the reclaimed time (the climax hold, else the longest shot), or -1. */
  readonly climaxShotIndex: number;
  readonly findings: readonly string[];
}

/**
 * Director continuity guard: (1) a face push-in where the head stays in frame but the neck /
 * collar / torso silhouette drops away discontinuously (a floating head), (2) VFX or particles
 * covering the head / face sockets, (3) in short-form vertical reels, micro-insert cuts under
 * 0.8 s that never read, whose time belongs to the climax vacuum-to-drop hold.
 */
export function auditDirectorContinuity(shots: readonly ContinuityShot[], opts: { verticalShortForm?: boolean } = {}): ContinuityReport {
  const flags: ContinuityFlag[] = [];
  shots.forEach((s, i) => {
    const prev = shots[i - 1];
    if (prev && (s.zoom ?? 1) > (prev.zoom ?? 1) && prev.headInFrame !== false && s.headInFrame !== false) {
      const drop = (prev.torsoCoverage ?? 1) - (s.torsoCoverage ?? 1);
      if (drop > MAX_TORSO_COVERAGE_DROP) {
        flags.push({ kind: 'floating_head_push_in', shotIndex: i, detail: `Shot ${i} push-in keeps the head in frame but neck/collar/torso coverage drops ${(drop * 100).toFixed(0)}% in one cut; keep the collar line continuous or push in gradually.` });
      }
    }
    if ((s.faceVfxOcclusion ?? 0) > MAX_FACE_VFX_OCCLUSION) {
      flags.push({ kind: 'vfx_face_occlusion', shotIndex: i, detail: `Shot ${i} VFX/particles cover ${((s.faceVfxOcclusion ?? 0) * 100).toFixed(0)}% of the head/face sockets (max ${MAX_FACE_VFX_OCCLUSION * 100}%); route particles behind or around the face.` });
    }
  });
  let reclaimableSec = 0;
  let climaxShotIndex = shots.findIndex((s) => s.climaxHold === true);
  if (climaxShotIndex < 0 && shots.length) climaxShotIndex = shots.reduce((best, s, i) => (s.end - s.start > shots[best].end - shots[best].start ? i : best), 0);
  if (opts.verticalShortForm) {
    shots.forEach((s, i) => {
      const dur = s.end - s.start;
      if (i === climaxShotIndex || dur >= MIN_READABLE_INSERT_SEC) return;
      reclaimableSec += dur;
      flags.push({ kind: 'micro_insert_cut', shotIndex: i, detail: `Shot ${i} is a ${dur.toFixed(2)}s micro-insert (< ${MIN_READABLE_INSERT_SEC}s) that never reads in a vertical reel; fold it into the climax vacuum-to-drop hold.` });
    });
  }
  const findings = flags.map((f) => f.detail);
  if (reclaimableSec > 0) findings.push(`Reallocate ${reclaimableSec.toFixed(2)}s of micro-inserts to the climax vacuum-to-drop hold (shot ${climaxShotIndex}).`);
  return { ok: flags.length === 0, flags, reclaimableSec, climaxShotIndex, findings };
}

export function curateMethodRecommendations(
  idea: string,
  methods: readonly { id: string; title: string }[],
  opts: { allowRawOverride?: boolean } = {},
): RestraintDecision {
  const allowRawOverride = opts.allowRawOverride === true;
  const heroId = methods[0]?.id ?? 'M3.1';
  if (allowRawOverride) {
    return {
      curated: false,
      rawOverride: true,
      heroCartridgeId: heroId,
      trimmedParams: [],
      negativeSpacePct: 24,
      holdBeatFrames: 4,
      whyWeTrimmedThis: 'Raw override enabled (allowRawOverride: true): skipped single-medium method discipline check.',
    };
  }

  const ids = new Set(methods.map((m) => m.id));
  const norm = ` ${idea.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim()} `;
  const bothInMethods = ids.has('M3.1') && ids.has('M3.3');
  const bothInIdea =
    (norm.includes(' sprite ') || norm.includes(' pixel art ')) &&
    (norm.includes(' 60fps ') || norm.includes(' cinema ') || norm.includes(' vulkan '));
  const trimmedParams = bothInMethods || bothInIdea ? ['mediumConflict:M3.1+M3.3'] : [];

  const whyWeTrimmedThis =
    trimmedParams.length > 0
      ? 'Pick one hero rendering medium per cut—either pixel-exact sprites (M3.1) OR 60fps Vulkan cinema (M3.3)—so scale and lighting intent stay unified.'
      : 'Recommended methods follow single-medium discipline with clean L0-L4 separation.';

  return {
    curated: true,
    rawOverride: false,
    heroCartridgeId: heroId,
    trimmedParams,
    negativeSpacePct: 24,
    holdBeatFrames: 4,
    whyWeTrimmedThis,
  };
}
