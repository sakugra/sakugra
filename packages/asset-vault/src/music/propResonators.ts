/**
 * Scene-struck prop resonator compiler (`propResonators.ts`).
 *
 * Compiles a `SonicBody` (including the canonical `ARMILLARY_RING_SONIC_BODY` brass ring
 * `[0.5, 1, 1.2, 1.5, 2]` excited by `audio.foley.pen_scratch`, and copper-plate
 * `[1, 2.76, 5.40, 8.93]`) into tuned modal patches structurally compatible with `exciterModal`.
 */
import {
  clamp,
  log,
  pow,
  type SonicBody,
  type SonicBodyMaterial,
  type SonicBodyShape,
} from '@sakugra/contracts';

const LN2 = 0.6931471805599453;

export type PropExciterKind =
  | 'pen_scratch'
  | 'landing_thump'
  | 'brush_swatter'
  | 'paper_crumple'
  | 'mallet'
  | 'pluck_click';

export interface CompiledPropModalPatch {
  readonly modeRatios: readonly number[];
  readonly modeAmps: readonly number[];
  readonly modeDecaysSec: readonly number[];
  readonly baseDecaySec: number;
  readonly dampingPermille: number;
  readonly stereoSpread: number;
  readonly pan: number;
  readonly gain: number;
  readonly exciterVaultId: string;
  readonly exciterKind: PropExciterKind;
  readonly exciterDryGain: number;
  readonly bodyGain: number;
  readonly exciter?: Float64Array | Float32Array;
  readonly exciterBank?: Readonly<Record<string, Float64Array | Float32Array>>;
  readonly naturalMidiCents: number;
  readonly sonicBody: SonicBody;
}

interface MaterialAcoustics {
  readonly baseDecaySec: number;
  readonly hfDampingExp: number;
  readonly speedScaleHzMm: number;
  readonly exciterDryGain: number;
  readonly defaultExciterId: string;
}

const MATERIAL_ACOUSTICS: Readonly<Record<SonicBodyMaterial, MaterialAcoustics>> = {
  brass: { baseDecaySec: 2.4, hfDampingExp: 0.45, speedScaleHzMm: 72000, exciterDryGain: 0.24, defaultExciterId: 'audio.foley.pen_scratch' },
  iron: { baseDecaySec: 2.1, hfDampingExp: 0.5, speedScaleHzMm: 88000, exciterDryGain: 0.28, defaultExciterId: 'audio.foley.pen_scratch' },
  copper: { baseDecaySec: 1.85, hfDampingExp: 0.55, speedScaleHzMm: 64000, exciterDryGain: 0.26, defaultExciterId: 'audio.foley.pen_scratch' },
  glass: { baseDecaySec: 2.9, hfDampingExp: 0.35, speedScaleHzMm: 96000, exciterDryGain: 0.2, defaultExciterId: 'audio.foley.pen_scratch' },
  wood: { baseDecaySec: 0.42, hfDampingExp: 0.85, speedScaleHzMm: 52000, exciterDryGain: 0.34, defaultExciterId: 'audio.foley.landing_thump' },
  stone: { baseDecaySec: 0.68, hfDampingExp: 0.72, speedScaleHzMm: 76000, exciterDryGain: 0.3, defaultExciterId: 'audio.foley.landing_thump' },
  membrane: { baseDecaySec: 0.55, hfDampingExp: 0.9, speedScaleHzMm: 26000, exciterDryGain: 0.32, defaultExciterId: 'audio.foley.landing_thump' },
  ceramic: { baseDecaySec: 1.35, hfDampingExp: 0.52, speedScaleHzMm: 82000, exciterDryGain: 0.24, defaultExciterId: 'audio.foley.pen_scratch' },
  paper: { baseDecaySec: 0.18, hfDampingExp: 1.15, speedScaleHzMm: 34000, exciterDryGain: 0.45, defaultExciterId: 'audio.foley.paper_crumple' },
};

const SHAPE_DEFAULT_MODE_RATIOS: Readonly<Record<SonicBodyShape, readonly number[]>> = {
  bar: [1, 2.76, 5.40, 8.93],
  ring: [0.5, 1, 1.2, 1.5, 2],
  plate: [1, 2.76, 5.40, 8.93],
  tube: [1, 2, 3, 4, 5],
  bell: [0.5, 1, 1.2, 1.5, 2, 2.514],
  membrane: [1, 1.59, 2.14, 2.30, 2.65],
  cavity: [1, 1.48, 2.04, 2.67],
};

export const ARMILLARY_RING_SONIC_BODY: SonicBody = {
  material: 'brass',
  shape: 'ring',
  sizeMm: 220,
  dampingPermille: 220,
  exciterVaultId: 'audio.foley.pen_scratch',
  modeRatios: [0.5, 1, 1.2, 1.5, 2],
};

export const COPPER_PLATE_SONIC_BODY: SonicBody = {
  material: 'copper',
  shape: 'plate',
  sizeMm: 180,
  dampingPermille: 320,
  exciterVaultId: 'audio.foley.pen_scratch',
  modeRatios: [1, 2.76, 5.40, 8.93],
};

export const MEMBRANE_DRUM_SONIC_BODY: SonicBody = {
  material: 'membrane',
  shape: 'membrane',
  sizeMm: 380,
  dampingPermille: 650,
  exciterVaultId: 'audio.foley.landing_thump',
  modeRatios: [1, 1.59, 2.14, 2.30, 2.65],
};

const FOUNDER_ATELIER_BUST_SONIC_BODY: SonicBody = {
  material: 'stone',
  shape: 'cavity',
  sizeMm: 420,
  dampingPermille: 540,
  exciterVaultId: 'audio.foley.landing_thump',
  modeRatios: [1, 1.48, 2.04, 2.67],
};

/**
 * Complete registry of physically grounded `SonicBody` descriptors covering every
 * `visual.props.*` and `visual.architecture.*` entry in `vault/index.json` (plus
 * physical shatter `visual.vfx.*` kits), excited exclusively by verified vault foley.
 */
export const VAULT_PROP_SONIC_BODIES: Readonly<Record<string, SonicBody>> = {
  // visual.props.* (all 10 vault props)
  'visual.props.armillary_sphere': ARMILLARY_RING_SONIC_BODY,
  'visual.props.shinobi_weapons': {
    material: 'iron',
    shape: 'bar',
    sizeMm: 740,
    dampingPermille: 190,
    exciterVaultId: 'audio.foley.pen_scratch',
    modeRatios: [1, 2.76, 5.40, 8.93],
  },
  'visual.props.mirror_bust': {
    material: 'glass',
    shape: 'plate',
    sizeMm: 360,
    dampingPermille: 210,
    exciterVaultId: 'audio.foley.pen_scratch',
    modeRatios: [1, 2.32, 3.89, 5.42, 7.68],
  },
  'visual.props.crystal_obelisk_shards': {
    material: 'glass',
    shape: 'bar',
    sizeMm: 480,
    dampingPermille: 150,
    exciterVaultId: 'audio.foley.pen_scratch',
    modeRatios: [1, 2.76, 5.40, 8.93, 13.34],
  },
  'visual.props.founder_atelier_bust': FOUNDER_ATELIER_BUST_SONIC_BODY,
  'visual.props.zeus_helix_bust': FOUNDER_ATELIER_BUST_SONIC_BODY,
  'visual.props.botanical_peony_stem': {
    material: 'paper',
    shape: 'plate',
    sizeMm: 160,
    dampingPermille: 760,
    exciterVaultId: 'audio.foley.paper_crumple',
    modeRatios: [1, 1.85, 3.12, 4.78],
  },
  'visual.props.isometric_penrose_totem': {
    material: 'ceramic',
    shape: 'bar',
    sizeMm: 310,
    dampingPermille: 360,
    exciterVaultId: 'audio.foley.pen_scratch',
    modeRatios: [1, 2.18, 3.94, 6.12],
  },
  'visual.props.winged_victory_statue': {
    material: 'stone',
    shape: 'bell',
    sizeMm: 1650,
    dampingPermille: 460,
    exciterVaultId: 'audio.foley.landing_thump',
    modeRatios: [0.5, 1, 1.38, 1.92, 2.64],
  },
  'visual.props.calligraphy_seal': {
    material: 'wood',
    shape: 'bar',
    sizeMm: 75,
    dampingPermille: 690,
    exciterVaultId: 'audio.foley.landing_thump',
    modeRatios: [1, 2.42, 4.68],
  },
  // visual.architecture.* (all 3 vault architecture kits)
  'visual.architecture.keystone_arch': {
    material: 'stone',
    shape: 'cavity',
    sizeMm: 2400,
    dampingPermille: 620,
    exciterVaultId: 'audio.foley.landing_thump',
    modeRatios: [1, 1.48, 2.04, 2.67, 3.41],
  },
  'visual.architecture.mirror_arch_pedestal': {
    material: 'brass',
    shape: 'tube',
    sizeMm: 1850,
    dampingPermille: 310,
    exciterVaultId: 'audio.foley.pen_scratch',
    modeRatios: [1, 2, 3, 4, 5],
  },
  'visual.architecture.stepped_plinth': {
    material: 'stone',
    shape: 'plate',
    sizeMm: 2800,
    dampingPermille: 710,
    exciterVaultId: 'audio.foley.landing_thump',
    modeRatios: [1, 1.62, 2.48, 3.55],
  },
  // Physical fracture visual.vfx.* kits
  'visual.vfx.voronoi_glass_fracture': {
    material: 'glass',
    shape: 'plate',
    sizeMm: 290,
    dampingPermille: 170,
    exciterVaultId: 'audio.foley.pen_scratch',
    modeRatios: [1, 2.45, 4.18, 6.21, 9.05],
  },
  'visual.vfx.keystone_shatter': {
    material: 'glass',
    shape: 'bar',
    sizeMm: 340,
    dampingPermille: 240,
    exciterVaultId: 'audio.foley.paper_crumple',
    modeRatios: [1, 2.61, 4.88, 7.92],
  },
  // Mechanical teardown visual.props.* kits
  'visual.props.mechanical_primitives': {
    material: 'brass',
    shape: 'ring',
    sizeMm: 84,
    dampingPermille: 260,
    exciterVaultId: 'audio.foley.chuck_jaw_ratchet',
    modeRatios: [1, 2.18, 3.84, 5.91, 8.42],
  },
  'visual.props.cordless_drill_cutaway': {
    material: 'iron',
    shape: 'bar',
    sizeMm: 260,
    dampingPermille: 340,
    exciterVaultId: 'audio.foley.clutch_ratchet_click',
    modeRatios: [1, 2.42, 4.65, 7.38, 10.6],
  },
  'visual.props.bicycle_freehub_cutaway': {
    material: 'iron',
    shape: 'ring',
    sizeMm: 110,
    dampingPermille: 300,
    exciterVaultId: 'audio.foley.freehub_pawl_snap',
    modeRatios: [1, 2.31, 4.12, 6.54, 9.3],
  },
  'visual.props.tourbillon_escapement': {
    material: 'brass',
    shape: 'ring',
    sizeMm: 42,
    dampingPermille: 210,
    exciterVaultId: 'audio.foley.escapement_triple_tick',
    modeRatios: [1, 2.46, 4.18, 6.72, 9.84],
  },
};

export const PROP_SONIC_BODIES: Readonly<Record<string, SonicBody>> = {
  armillary_ring: ARMILLARY_RING_SONIC_BODY,
  'visual.props.armillary_sphere': ARMILLARY_RING_SONIC_BODY,
  'music.props.armillary_ring': ARMILLARY_RING_SONIC_BODY,
  copper_plate: COPPER_PLATE_SONIC_BODY,
  'music.props.copper_plate': COPPER_PLATE_SONIC_BODY,
  membrane_drum: MEMBRANE_DRUM_SONIC_BODY,
  'music.props.membrane_drum': MEMBRANE_DRUM_SONIC_BODY,
};

/** Look up a registered `SonicBody` by vault asset ID or canonical prop alias. */
export function getPropSonicBody(vaultId: string): SonicBody | null {
  if (Object.prototype.hasOwnProperty.call(VAULT_PROP_SONIC_BODIES, vaultId)) {
    return VAULT_PROP_SONIC_BODIES[vaultId];
  }
  if (Object.prototype.hasOwnProperty.call(PROP_SONIC_BODIES, vaultId)) {
    return PROP_SONIC_BODIES[vaultId];
  }
  return null;
}

/** Return all registered vault prop & architecture `SonicBody` entries in deterministic ASCII order. */
export function listPropSonicBodies(): readonly { readonly vaultId: string; readonly body: SonicBody }[] {
  const keys = Object.keys(VAULT_PROP_SONIC_BODIES).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return keys.map((vaultId) => ({
    vaultId,
    body: VAULT_PROP_SONIC_BODIES[vaultId],
  }));
}

function exciterKindFromId(vaultId: string): PropExciterKind {
  if (vaultId.includes('landing_thump')) return 'landing_thump';
  if (vaultId.includes('brush_swatter')) return 'brush_swatter';
  if (vaultId.includes('paper_crumple')) return 'paper_crumple';
  return 'pen_scratch';
}

export interface CompileSonicBodyOptions {
  readonly exciter?: Float64Array | Float32Array;
  readonly exciterBank?: Readonly<Record<string, Float64Array | Float32Array>>;
  readonly gain?: number;
  readonly pan?: number;
  readonly stereoSpread?: number;
}

/**
 * Compile a `SonicBody` specification into a tuned modal resonator patch ready for `exciterModalInstrument`.
 */
export function compileSonicBodyToModalPatch(
  body: SonicBody,
  opts: CompileSonicBodyOptions = {},
): CompiledPropModalPatch {
  const mat = MATERIAL_ACOUSTICS[body.material];
  const ratios =
    body.modeRatios && body.modeRatios.length > 0
      ? [...body.modeRatios]
      : [...SHAPE_DEFAULT_MODE_RATIOS[body.shape]];

  const sizeMm = clamp(body.sizeMm, 20, 4000);
  const sizeScale = pow(sizeMm / 200, 0.35);
  const dampScale = clamp(1.35 - body.dampingPermille / 1000, 0.18, 1.5);
  const baseDecaySec = clamp(mat.baseDecaySec * sizeScale * dampScale, 0.04, 6.0);

  const modeAmps: number[] = [];
  const modeDecaysSec: number[] = [];
  for (let m = 0; m < ratios.length; m++) {
    const r = Math.max(0.25, ratios[m]);
    // Hum partial (ratio < 1) gets warm foundation weight; upper partials roll off smoothly
    const amp = r < 0.9 ? 0.72 : 1 / pow(m + 1, 0.7);
    const tau = clamp(baseDecaySec / pow(r, mat.hfDampingExp), 0.02, 6.0);
    modeAmps.push(amp);
    modeDecaysSec.push(tau);
  }

  const naturalHz = clamp(mat.speedScaleHzMm / sizeMm, 45, 2400);
  const naturalMidiCents = Math.round(6900 + (1200 * log(naturalHz / 440)) / LN2);
  const exciterVaultId = body.exciterVaultId ?? mat.defaultExciterId;

  return {
    modeRatios: ratios,
    modeAmps,
    modeDecaysSec,
    baseDecaySec,
    dampingPermille: body.dampingPermille,
    stereoSpread: clamp(opts.stereoSpread ?? 0.35, 0, 1),
    pan: clamp(opts.pan ?? 0, -1, 1),
    gain: opts.gain ?? 0.55,
    exciterVaultId,
    exciterKind: exciterKindFromId(exciterVaultId),
    exciterDryGain: mat.exciterDryGain,
    bodyGain: 0.9,
    exciter: opts.exciter,
    exciterBank: opts.exciterBank,
    naturalMidiCents,
    sonicBody: body,
  };
}
