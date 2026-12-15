# Proposed contract deltas from `wt-rig`

Nothing in `packages/contracts/` was edited. Everything below is carried today in rig-core's own types, next to the contract objects. Each item says where the data lives now, so Stage 3 can wire it without the delta and adopt the delta later.

## 1. Shell layers need skirt geometry

`AttireLayer` (kind `shell`) has `u_range`, `offset_texels`, `hem_noise_px` and `seed`, but a tunic, robe or fauld hangs below the tube's first ring, and the schema rejects unknown keys.

Proposed optional fields on `AttireLayer`:

| Field | Type | Meaning |
|---|---|---|
| `skirt_m` | number >= 0 | how far the hem hangs past the tube's first ring, metres |
| `skirt_flare` | number > 0 | radial flare at the hem against the first ring |
| `skirt_rings` | int >= 1 | rings in the skirt |
| `drape_over` | string[] | capsule ids the skirt is pushed out of |
| `part_id` | u16 | part id of the shell triangles |

Today: `ShellParams` in `src/attire.ts`, returned by `castExtras(presetId).shells`, matched to the layer by `id`. The preset encodes the skirt length as a negative `u_range[0]`.

## 2. Attachment layers need a shape

`AttireLayer` (kind `attachment`) names a bone and a material and nothing else.

Proposed optional fields: `shape` (`ellipsoid` | `cone`), `pos` (vec3, bone-local), `rot` (quat), `size` (vec3), `cut_y` (number, ellipsoid dome cut), `occlusion_group` (u8), `part_id` (u16).

Today: `AttachmentSpec` in `src/attire.ts`, returned by `castExtras(presetId).attachments` (Hair B scalp and clumps, smith hat, pauldrons, helm).

## 3. A body can carry its own light

The drowned husk has lit eyes and a lit heart; `RigPreset` has no place for emission that is not a weapon.

Proposed: `RigPreset.glows?: { id, bone, pos: vec3, radius_px, intensity, material: u8 }[]`.

Today: `GlowSpec` in `src/presets.ts`, returned by `castExtras(presetId).glows`; `appendCharacter` emits a `point_glow` and a 1 px emissive stroke for each.

## 4. A weapon can have more than one socket

The twin blades are two `WeaponSpec`s (right hand, left hand), and `ExportManifest.weapon` holds one id.

Proposed: either `ExportManifest.weapons?: string[]`, or a `WeaponSet { id, parts: WeaponSpec[] }` contract. Today: `WEAPONS[id]()` returns `WeaponSpec[]`; the bake kit writes the first spec's id (`jane_blade_moon`) into the manifest and the recipe id carries the set name (`twin_blades`).

## 5. Per-key weapon scale

The manifest grows the weapon from a spark, and the halo's slash lashes its orbit out. `MotionKey` has no weapon channel.

Proposed: `MotionKey.weapon_scale?: number` (0..3; 1 when absent).

Today: `clipWeaponScale(state, weapon)` returns a `number[]` beside the clip, passed to `appendCharacter` as `weaponScale` and to `smearSubframes` as `scales`.

## 6. Halo details

- `HaloOrbitSpec` has no spring for the counter-lean. Today the lean uses `MotionClip.spring` when present, otherwise wn 14, zeta 0.7. Proposed: `counter_lean_spring?: { wn, zeta }`.
- The halo's chain is drawn from the pivot to the moving ball, so the `a`/`b` of its `StrokeSpec` shaft and of its `core_segment` emission are placeholders (pivot to `[radius, 0, 0]`). Proposed: an explicit `EmissionSpec.kind` value `halo_chain` and a shaft flag `to_halo_ball`, so a reader of the spec is not misled.
- The halo's `SmearSpec.trail` is given in the chain frame (`haloXf`: local +Y from the pivot to the ball), not in the socket frame. Proposed: document this, or add `SmearSpec.frame?: 'socket' | 'halo_chain'`.
- Head clearance is checked by `haloHeadClearance` in rig-core's tests only. Proposed: `ExportTelemetry.halo?: { ball_gap_m, chain_gap_m, required_m }` so the gate can check it on every export.

## 7. Texel budget in telemetry (optional)

`texelBudget(preset)` reports every paint band and shell (size in texels, offset, hem noise). Proposed: `ExportTelemetry.attire_budget?: { layer, along_px, around_px, ok }[]` so a recipe that shrinks a preset cannot silently produce sub-texel bands.

## Behaviour changes behind new functions

None of the Stage 1 exports changed signature or output (`rig.test.ts` and the tracer golden pass unchanged). The new behaviour is reached only through new functions; see the table in `STATE.md` ("Behaviour behind new functions").

Two behaviours of this workstream's own Stage 2 functions changed at M7 (no contract change needed, listed so a reader of an earlier commit is not surprised):

- `stateCell(preset, 'prone_wake')` may return a larger cell than `preset.cell` (the lying body has to fit). `ExportManifest.cell` already carries the cell per export.
- `gameplayClip('crystal_slash', { weapon: 'war_javelin' })` thrusts 22.5 degrees to the right of straight ahead by default; `javelinThrustYawDeg: 0` gives the earlier straight thrust.

## 8. Critique in telemetry (optional)

`critiqueSheet` works on the exported PNGs alone. If the studio wants the findings to travel with an export: `ExportTelemetry.critique?: { errors, warnings, findings: { rule, level, row, col, value, limit }[] }`. Today it is computed on demand (`scripts/bake.ts critique`), not stored.
