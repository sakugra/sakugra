/**
 * Shadow Shinobi colour law: one 45-colour palette and its RampSpec (material id = ramp index).
 * Every ramp rises strictly in Rec.601 luma, so the renderer's uint8 ramp-index shading and the
 * Style Cartridge bridge both see ordered tone steps. Pure data + exact integer checks: no trig.
 *
 * `registerShinobiRamps()` adds the spec to the engine's runtime ramp table. rig-core resolves
 * materials through `RAMP_SPECS[preset.ramp_spec]` (buildHumanoid, weapon builders, glb), and the
 * table has no public register call, so a project that brings its own palette has to add its
 * entry at runtime. Nothing under packages/ is edited. See docs/telemetry/p2_fable_notes.md (F1).
 */
import { PALETTES, PaletteSpec, RAMP_SPECS, RampSpec, assertValid, materialId, validateRampSpec, type Ramp } from '@sakugra/contracts';

export const SHINOBI_RAMP_ID = 'shadow_shinobi';

type RampDef = [name: string, hexes: string[], emissive?: boolean];

/** Darkest to lightest. The first two entries of the palette are the outline and the occlusion ink. */
const DEFS: RampDef[] = [
  // Under-suit, hood and limb wraps: the near-black the silhouette is cut from.
  ['shadow_wrap', ['111318', '1d2129', '2c323d', '414a59']],
  // Gi jacket, sleeves and trousers: night indigo, one clear step above the wraps.
  ['gi_indigo', ['141a33', '1f2a4d', '2e3f6e', '46609a', '6b86bd']],
  // The eye slit and the bare fingers: the only warm flesh on the figure.
  ['skin', ['5e4034', '8a5f4a', 'b98a6c', 'dcb596']],
  // Neck scarf and forehead band: the hot accent that trails every motion.
  ['scarf_crimson', ['4a0f18', '7a1622', 'b0222b', 'e04a3a']],
  // Inner face of the scarf, so a twisting ribbon shows two readable sides.
  ['scarf_shade', ['2b0a10', '5a121b', '8c1a24']],
  // Obi sash and its two tails: ember orange, apart from the crimson at 1 texel.
  ['obi_ember', ['5a1f0c', '8f3a12', 'c8611c', 'f0983a']],
  ['obi_shade', ['3a1408', '6e2a0e', 'a34a16']],
  // The blade: moonlit steel. Emissive, so the edge and its smear reach the `_e` sheet.
  ['moon_steel', ['39445c', '5c6b8a', '8fa3c4', 'bcd0ee', 'e6f1ff'], true],
  // Scabbard lacquer.
  ['lacquer', ['0a0a0f', '16161f', '262633', '3b3b4f']],
  // Guard, scabbard mouth and end cap.
  ['brass', ['5c3a0e', '8f5d14', 'c98a1e', 'f2bd3f']],
  // Throwing daggers. Emissive for the same reason as the blade: a 2 texel dagger must reach `_e`.
  ['dagger_iron', ['343a46', '596273', '8792a6', 'c3ccdb'], true],
  // Split-toe boots.
  ['tabi', ['0f0c0b', '1b1715', '2e2c2c', '45413f']],
  // Smoke-parry puffs.
  ['smoke', ['3a3d46', '5d616c', '8b909c', 'bfc4cf', 'e9ecf2']],
];

function build(): { palette: PaletteSpec; ramps: RampSpec } {
  const colors: string[] = ['000000', '0f0c0b'];
  for (const [, hexes] of DEFS) for (const h of hexes) if (!colors.includes(h)) colors.push(h);
  const palette: PaletteSpec = { id: SHINOBI_RAMP_ID, colors };
  assertValid(PaletteSpec, palette, `palette ${SHINOBI_RAMP_ID}`);
  const ramps: Ramp[] = DEFS.map(([name, hexes, emissive]) => ({ name, indices: hexes.map((h) => colors.indexOf(h)), emissive: emissive === true }));
  const spec: RampSpec = { id: SHINOBI_RAMP_ID, palette: SHINOBI_RAMP_ID, ramps, outline: 0, ink: 1 };
  assertValid(RampSpec, spec, `ramps ${SHINOBI_RAMP_ID}`);
  const errs = validateRampSpec(spec, palette);
  if (errs.length) throw new Error(`ramps ${SHINOBI_RAMP_ID}: ${errs.join('; ')}`);
  return { palette, ramps: spec };
}

const BUILT = build();
export const SHINOBI_PALETTE: PaletteSpec = BUILT.palette;
export const SHINOBI_RAMPS: RampSpec = BUILT.ramps;

/** Idempotent. Call before building the rig or any weapon. */
export function registerShinobiRamps(): void {
  RAMP_SPECS[SHINOBI_RAMP_ID] ??= SHINOBI_RAMPS;
  PALETTES[SHINOBI_RAMP_ID] ??= SHINOBI_PALETTE;
}

/** Material id (ramp index) of a named shinobi ramp. */
export const M = (name: string): number => materialId(SHINOBI_RAMPS, name);

/** The ramp table as the design brief prints it. */
export function rampTable(): { name: string; hex: string[]; emissive: boolean }[] {
  return SHINOBI_RAMPS.ramps.map((r) => ({ name: r.name, hex: r.indices.map((i) => SHINOBI_PALETTE.colors[i]), emissive: r.emissive }));
}
