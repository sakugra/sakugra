# Proposed contract deltas (pixel-renderer)

Nothing here is applied. `packages/contracts` is frozen for this workstream; until the owner
takes a delta, the data lives in this package's own types and the default behaviour is the
Stage 1 behaviour.

## 1. `LookSpec.style_params` (optional)

**Why.** The four styles need numbers that `LookSpec` has no field for. Today they are
`StyleParams` in `src/shade.ts`, defaulted per style by `STYLE_DEFAULTS` and overridable per
render through `RenderOptions.style`. A look saved to disk cannot carry them.

**Shape.** Optional object on `LookSpec`; every field optional; missing = the style default.

| Field | Type | Used by | Default |
| :--- | :--- | :--- | :--- |
| `tone_cuts` | `[number, number]`, 0..1 ascending | `carved_woodcut`, `cel_ink` | woodcut `[0.42, 0.72]`, cel `[0.5, 0.97]` |
| `hatch_period` | int, 0 or >= 2 | `carved_woodcut` | 3 |
| `hatch_min_run` | int >= 0 | `carved_woodcut` | 4 |
| `rim_cut` | number > 0 | `cel_ink` | 0.2 |
| `flat_from_top` | int >= 0 | `shading_mode: relit_flat` | 1 |
| `dog_gain_q8` | int >= 0 | `portrait_chiaroscuro` | 166 |
| `contrast_q8` | int > 0 | `portrait_chiaroscuro` | 352 |
| `dither_q8` | int 0..256 | `portrait_chiaroscuro` | 112 |
| `sobel_ink` | int >= 0 (0 = off) | `portrait_chiaroscuro` | 300 |

**Compatibility.** Additive and optional: existing looks and the tracer manifest are unchanged.

## 2. `LookSpec.stroke_corner_clean` (optional boolean, default false)

**Why.** `RenderOptions.strokeCornerClean` removes the L-corner texel where two 1 px segments
of one stroke part meet at a right angle. It changes pixels on bent cloth centre-lines, so it
is off by default. It belongs with the look, not with the call site.

**Compatibility.** Additive. The tracer walk has no such joint (tested), so switching it on for
`sakugra_pixel` would not move the tracer bytes.

## 3. `ExportTelemetry.style_ink_texels` (optional int)

**Why.** `portrait_chiaroscuro` draws Sobel ink inside a part. It is not occlusion ink, so it is
not counted in `ink_pairs` and gate 4's interior-seam rule does not see it. That is the intent of
the look, but a reader of the telemetry cannot tell how much of it there is. The kernel already
marks these texels (`RULE.style_ink` in `CellResult.rule`).

**Compatibility.** Additive. Gate 4 would not need to change; the number is for the report.

## 4. Face landmark triangle table in contracts (new constant)

**Why.** `renderPortrait` takes the face tracker's own triangle table when the caller has one
and otherwise triangulates the landmarks itself (Delaunay of the capture view). The built-in
triangulation is exact and deterministic, but it is the convex hull of the landmarks: it
covers the eyes and the open mouth and it changes with the capture pose. The tracker's
468-point tessellation has neither problem. Today that table exists only inside the vendored
tracker (webcam-shader-lab loads it from a CDN), so each package that wants it would carry
its own copy.

**Shape.** `FACE_LANDMARK_COUNT = 468` and `FACE_TRIANGLES: readonly number[]` (three landmark
indices per triangle) in `packages/contracts`, generated once from the vendored tracker, with
its SHA-256 pinned in a test. The canonical `.landmarks.json` face block then needs no
triangles of its own.

**Compatibility.** Additive. `renderPortrait(landmarks, ramps, { triangles: FACE_TRIANGLES })`
works today; without the option nothing changes.

## 5. `PixelPatch` for a portrait

**Why.** `PixelPatch` names its cell by `clip_id`, `dir` and `frame`. A portrait cell has none
of these; the tests use `clip_id: 'portrait'`, `dir: 's'`, `frame: 0` and rely on
`geometry_hash` (which does identify the pose). If portraits are to carry patches, the
contract should say what the three fields hold for one, or make `dir` and `frame` optional.

**Compatibility.** A convention costs nothing; optional fields are additive.
