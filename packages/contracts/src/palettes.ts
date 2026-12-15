/**
 * Embedded cast palettes. The `.hex` files in packages/contracts/palettes/ are the
 * on-disk source used by artkit/stripcheck.py; a conformance test keeps them equal to
 * these arrays, and checks that `hero` still begins with artkit's hero.hex.
 */
import { assertValid } from './schema.ts';
import { PaletteSpec, RampSpec, type Ramp } from './schemas.ts';
import { validateRampSpec } from './palette.ts';

/** artkit/palettes/hero.hex, in file order (indices 0..51 are frozen). */
const HERO_BASE = [
  '000000', '0f0c0b', '130030', '1b0046', '1b1715', '18143e', '231b30', '20211d', '262320', '211e42', '2d1a4b', '2b006e', '302522',
  '540505', '302b26', '262065', '33302c', '3d3329', '400a95', '43335c', '474136', '772222', '4f2d84', '464646', '4900bd', '535047',
  '5a5348', '5700e0', 'a31313', '6300ff', '71559e', '7545c1', '6d6962', '727272', '9958ff', 'ff4b4b', 'bb91ff', 'b0b0b0', 'f6f6f6',
  'ffffff', '2b2220', '4a3f3a', '726d6c', 'a0a8b6', 'd6dde8', '3a1f6b', '55309a', '4a151b', '6e1a20', '962428', 'c4442f', '2e2c2c',
];
export const HERO_BASE_COUNT = HERO_BASE.length;

const MOON_SILVER = ['39445c', '5c6b8a', '8fa3c4', 'bcd0ee', 'e6f1ff'];
const HEAVEN_GOLD = ['5c3a0e', '8f5d14', 'c98a1e', 'f2bd3f', 'ffe27a', 'fff6cf'];
const SKIN_WARM = ['5e4034', '8a5f4a', 'b98a6c', 'dcb596'];
const INK = ['000000', '0f0c0b'];

type RampDef = [name: string, hexes: string[], emissive?: boolean];

function build(id: string, colors: string[], defs: RampDef[]): { palette: PaletteSpec; ramps: RampSpec } {
  const palette: PaletteSpec = { id, colors };
  assertValid(PaletteSpec, palette, `palette ${id}`);
  const ramps: Ramp[] = defs.map(([name, hexes, emissive]) => ({
    name,
    indices: hexes.map((h) => {
      const i = colors.indexOf(h);
      if (i < 0) throw new Error(`palette ${id}: ramp ${name} uses ${h}, which is not on the palette`);
      return i;
    }),
    emissive: emissive === true,
  }));
  const spec: RampSpec = { id, palette: id, ramps, outline: colors.indexOf('000000'), ink: colors.indexOf('0f0c0b') };
  assertValid(RampSpec, spec, `ramps ${id}`);
  const errs = validateRampSpec(spec, palette);
  if (errs.length) throw new Error(`ramps ${id}: ${errs.join('; ')}`);
  return { palette, ramps: spec };
}

/** Collect unique colours in first-seen order. */
function uniq(...groups: string[][]): string[] {
  const out: string[] = [];
  for (const g of groups) for (const c of g) if (!out.includes(c)) out.push(c);
  return out;
}

const LIVING_LIGHT: RampDef[] = [
  ['moon_silver', MOON_SILVER, true],
  ['heaven_gold', HEAVEN_GOLD, true],
];

const hero = build('hero', uniq(HERO_BASE, MOON_SILVER, HEAVEN_GOLD, SKIN_WARM), [
  ['skin', SKIN_WARM],
  ['tunic_charcoal', ['0f0c0b', '1b1715', '262320', '302b26', '33302c']],
  ['leather', ['302522', '3d3329', '474136', '5a5348']],
  ['hair', ['0f0c0b', '1b1715', '2b2220', '4a3f3a']],
  ['scarf_crimson', ['4a151b', '6e1a20', '962428', 'c4442f']],
  ['steel', ['464646', '727272', 'b0b0b0', 'f6f6f6']],
  ...LIVING_LIGHT,
  ['violet_crystal', ['400a95', '4900bd', '6300ff', '9958ff', 'bb91ff'], true],
  ['boot_dark', ['000000', '0f0c0b', '1b1715', '2e2c2c']],
  ['blood', ['540505', '772222', 'a31313', 'ff4b4b']],
  ['cloth_ash', ['4a3f3a', '726d6c', 'a0a8b6', 'd6dde8']],
]);

const ROBE_VIOLET = ['231b30', '2d1a4b', '43335c', '71559e'];
const HAIR_SILVER = ['464646', '727272', 'b0b0b0', 'f6f6f6'];
const LEATHER = ['302522', '3d3329', '474136', '5a5348'];
const sage = build('sage', uniq(INK, SKIN_WARM, ROBE_VIOLET, HAIR_SILVER, LEATHER, MOON_SILVER, HEAVEN_GOLD, ['1b1715', '2e2c2c']), [
  ['skin', SKIN_WARM],
  ['robe_violet', ROBE_VIOLET],
  ['hair_silver', HAIR_SILVER],
  ['leather', LEATHER],
  ['trim_gold', ['5c3a0e', '8f5d14', 'c98a1e', 'f2bd3f']],
  ...LIVING_LIGHT,
  ['boot_dark', ['000000', '0f0c0b', '1b1715', '2e2c2c']],
]);

const CLOAK_GREEN = ['0f1f17', '1a3324', '274d36', '3a6e4d', '5a9169'];
const HAIR_AUBURN = ['2e150e', '54261a', '803d22', 'ab5a2c'];
const jane = build('jane', uniq(INK, SKIN_WARM, CLOAK_GREEN, HAIR_AUBURN, LEATHER, MOON_SILVER, HEAVEN_GOLD, ['1b1715', '2e2c2c']), [
  ['skin', SKIN_WARM],
  ['cloak_green', CLOAK_GREEN],
  ['hair_auburn', HAIR_AUBURN],
  ['leather', LEATHER],
  ...LIVING_LIGHT,
  ['boot_dark', ['000000', '0f0c0b', '1b1715', '2e2c2c']],
]);

const DRESS_OCHRE = ['3d2a14', '6b4a1e', '9a7230', 'c9a04e'];
const SHAWL_ASH = ['4a3f3a', '726d6c', 'a0a8b6', 'd6dde8'];
const HAIR_DARK = ['0f0c0b', '1b1715', '2b2220', '4a3f3a'];
const scout = build('scout', uniq(INK, SKIN_WARM, DRESS_OCHRE, SHAWL_ASH, HAIR_DARK, LEATHER, ['2e2c2c']), [
  ['skin', SKIN_WARM],
  ['dress_ochre', DRESS_OCHRE],
  ['shawl_ash', SHAWL_ASH],
  ['hair_dark', HAIR_DARK],
  ['leather', LEATHER],
  ['boot_dark', ['000000', '0f0c0b', '1b1715', '2e2c2c']],
]);

const IRON = ['1c1e22', '33373d', '555b63', '858c95', 'bcc2c9'];
const GAMBESON_RUST = ['2e1a12', '5a2e1a', '8c4a24', 'bf7038'];
const BRAND_EMBER = ['5a1206', 'a3260a', 'e8591a', 'ffa53d', 'ffe08a'];
const smith = build('smith', uniq(INK, SKIN_WARM, IRON, GAMBESON_RUST, BRAND_EMBER, HAIR_DARK, LEATHER, ['2e2c2c']), [
  ['skin', SKIN_WARM],
  ['iron', IRON],
  ['gambeson_rust', GAMBESON_RUST],
  ['hair_dark', HAIR_DARK],
  ['leather', LEATHER],
  ['brand_ember', BRAND_EMBER, true],
  ['boot_dark', ['000000', '0f0c0b', '1b1715', '2e2c2c']],
]);

const HUSK_PALLOR = ['0c1a1c', '16302f', '245049', '3c7a6c', '6fb09a', 'b5dccb'];
const HUSK_ROT = ['14110f', '2a221c', '463a2e', '6b5a45'];
const DROWN_GLOW = ['0a4a5c', '1487a0', '3fd0e0', 'c6f6ff'];
const drowned = build('drowned', uniq(INK, HUSK_PALLOR, HUSK_ROT, DROWN_GLOW, ['1b1715', '2e2c2c']), [
  ['husk_pallor', HUSK_PALLOR],
  ['husk_rot', HUSK_ROT],
  ['drown_glow', DROWN_GLOW, true],
  ['boot_dark', ['000000', '0f0c0b', '1b1715', '2e2c2c']],
]);

export const PALETTES: Record<string, PaletteSpec> = {
  hero: hero.palette,
  sage: sage.palette,
  jane: jane.palette,
  scout: scout.palette,
  smith: smith.palette,
  drowned: drowned.palette,
};

export const RAMP_SPECS: Record<string, RampSpec> = {
  hero: hero.ramps,
  sage: sage.ramps,
  jane: jane.ramps,
  scout: scout.ramps,
  smith: smith.ramps,
  drowned: drowned.ramps,
};

/** Built-in cast palettes only (mirrors the on-disk `.hex` files); custom registrations are not added. */
export const PALETTE_IDS = Object.keys(PALETTES);

const BUILT_IN_IDS = new Set(PALETTE_IDS);

/**
 * Validate and register a custom ramp spec into `RAMP_SPECS` (and its palette into `PALETTES` when
 * given; otherwise `spec.palette` must already be registered). Built-in cast ids cannot be replaced.
 */
export function registerRampSpec(spec: RampSpec, palette?: PaletteSpec): void {
  assertValid(RampSpec, spec, `ramps ${spec.id}`);
  if (palette) assertValid(PaletteSpec, palette, `palette ${palette.id}`);
  for (const id of [spec.id, palette?.id]) if (id !== undefined && BUILT_IN_IDS.has(id)) throw new Error(`"${id}" is a built-in cast palette and cannot be replaced`);
  const pal = palette ?? (Object.hasOwn(PALETTES, spec.palette) ? PALETTES[spec.palette] : undefined);
  if (!pal) throw new Error(`ramps ${spec.id}: unknown palette "${spec.palette}"`);
  if (pal.id !== spec.palette) throw new Error(`ramps ${spec.id}: references palette "${spec.palette}" but palette "${pal.id}" was given`);
  const errs = validateRampSpec(spec, pal);
  if (errs.length) throw new Error(`ramps ${spec.id}: ${errs.join('; ')}`);
  if (palette) PALETTES[palette.id] = palette;
  RAMP_SPECS[spec.id] = spec;
}
