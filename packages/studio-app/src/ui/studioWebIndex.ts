/**
 * Sakugra browser-clean Studio web boundary (`@sakugra/studio-app/studio-web`).
 * Exposes declarative FilmDoc direct manipulation and Bezier/spring curve editing
 * with zero Node.js imports.
 */
export * from './filmDocCurves.ts';
export * from './filmDocModel.ts';
export * from './filmDocStageNudge.ts';
export {
  callableFilmRecipe,
  createFilmDocController,
  createFilmDocEditorPanel,
  nudgeKineticCue,
  nudgeLayerTransform,
  nudgeMaskAperture,
  perspectiveCamera,
  putFilmKey,
  removeAtomicOperator,
  removeCaptionCue,
  removeFilmLayer,
  reorderAtomicOperator,
  setFilmEvents,
  setLayerBlendMode,
  setLayerMask,
  toggleBlackoutCut,
  updateFilmLayer,
  upsertAtomicOperator,
  upsertCaptionCue,
  upsertFilmLayer,
  upsertKineticTextCue,
} from './filmDocEditor.ts';
