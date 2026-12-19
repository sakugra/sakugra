/**
 * Deterministic `FilmDoc.lanes.comp.postFx` execution helper (`compPostFx.ts`).
 * Split from `alchemyPipeline.ts` to keep every file in `src/film/` strictly under 35 KB.
 */
import {
  ANIME_CEL_CARD_KINDS,
  VFX_OPERATOR_IDS,
  VFX_OPTICAL_IDS,
  VFX_STYLE_LOOK_IDS,
  runVfxPassGraph,
  type AnimeCelCardKind,
  type VfxOperatorId,
  type VfxOpticalId,
  type VfxPassNode,
  type VfxStyleLookId,
} from '@sakugra/cinema-gpu';
import type { FilmDoc } from '@sakugra/contracts';

/** Apply declarative `film.lanes.comp.postFx` passes deterministically via `gpuVfxEngine`. */
export function applyFilmCompPostFx(
  rgba: Uint8Array,
  width: number,
  height: number,
  frame: number,
  postFx: FilmDoc['lanes']['comp']['postFx'] | undefined,
  seed: number,
): Uint8Array {
  if (!postFx || postFx.length === 0) return rgba;
  const passes: VfxPassNode[] = [];
  for (const fx of postFx) {
    if (fx.kind === 'ref') {
      const ref = fx.effectRef.trim();
      const [prefix, id] = ref.includes(':') ? ref.split(':', 2) : ['', ref];
      if ((prefix === 'optical' || !prefix) && (VFX_OPTICAL_IDS as readonly string[]).includes(id)) {
        passes.push({ kind: 'optical', effect: id as VfxOpticalId, frame, seed });
      } else if ((prefix === 'operator' || !prefix) && (VFX_OPERATOR_IDS as readonly string[]).includes(id)) {
        passes.push({ kind: 'operator', op: id as VfxOperatorId, frame, seed });
      } else if ((prefix === 'look' || prefix === 'aov_style' || !prefix) && (VFX_STYLE_LOOK_IDS as readonly string[]).includes(id)) {
        passes.push({ kind: 'aov_style', look: id as VfxStyleLookId, seed });
      } else if ((prefix === 'cel' || prefix === 'cel_card') && (ANIME_CEL_CARD_KINDS as readonly string[]).includes(id)) {
        passes.push({ kind: 'cel_card', card: id as AnimeCelCardKind, seed });
      }
    } else if (fx.kind === 'cinema') {
      if ((fx.spec.asciiEdgeMix ?? 0) > 0.05) passes.push({ kind: 'aov_style', look: 'ascii_c11', intensity: fx.spec.asciiEdgeMix, seed });
      if ((fx.spec.chromaticDispersion ?? 0) > 0.05) passes.push({ kind: 'optical', effect: 'minidv_2000s', intensity: Math.min(1, fx.spec.chromaticDispersion), frame, seed });
    }
  }
  if (passes.length === 0) return rgba;
  return runVfxPassGraph({ width, height, beautyRgba: rgba }, { passes, capturePassPeels: false }).rgba;
}
