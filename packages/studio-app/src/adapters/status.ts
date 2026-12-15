/**
 * Adapter status: one line per call into another package's Phase 1 feature, with the native
 * export it is wired to and what runs today. Shown by the kernel's `describe` and kept in
 * step with the table in STATE.md. `native_present` is looked up at run time (the named
 * export exists in this build); `null` means the fact is not knowable inside the kernel and
 * is decided at run time elsewhere. Pure, no Node or DOM imports.
 */
import * as mocap from '@sakugra/mocap-bridge';
import * as renderer from '@sakugra/pixel-renderer';
import * as rig from '@sakugra/rig-core';

export interface AdapterStatus {
  id: string;
  file: string;
  /** The native export(s) the adapter calls. */
  native: string;
  /** Every export named in `native` exists in this build; null when that cannot be seen from the kernel. */
  native_present: boolean | null;
  /** The adapter calls the native export; no studio stand-in is left for it. */
  wired: boolean;
  /** What runs today. */
  today: string;
  /** What is still open, or '' when nothing is. */
  open: string;
}

const has = (mod: unknown, ...names: string[]): boolean => names.every((name) => name in (mod as Record<string, unknown>));

export function adapterStatus(): AdapterStatus[] {
  return [
    {
      id: 'cast_presets',
      file: 'src/adapters/castPresets.ts',
      native: 'rig-core CAST_PRESETS, castExtras, appendCharacter, gameplayClip, stateCell, WEAPONS',
      native_present: has(rig, 'CAST_PRESETS', 'castExtras', 'appendCharacter', 'gameplayClip', 'stateCell', 'WEAPONS'),
      wired: true,
      today: 'capsule_man and the nine cast presets, each drawn dressed (appendCharacter with castExtras) at rest or in a gameplay state, on its stateCell at its own metres_per_texel',
      open: '',
    },
    {
      id: 'explain_texel',
      file: 'src/adapters/explainTexel.ts',
      native: 'pixel-renderer explainTexel',
      native_present: has(renderer, 'explainTexel', 'resolvePatches'),
      wired: true,
      today: 'the Texel Inspector answers with explainTexel on the cell the sheet holds (same options and applied patch edits): owner candidates, ink measure, rule flags, per-pass history',
      open: '',
    },
    {
      id: 'pixel_patch',
      file: 'src/adapters/pixelPatch.ts',
      native: 'pixel-renderer applyPixelPatch, checkPixelPatch, SheetJob.patches',
      native_present: has(renderer, 'applyPixelPatch', 'checkPixelPatch', 'resolvePatches'),
      wired: true,
      today: 'the brush previews with applyPixelPatch (report and gate checks shown); patches are the px recipe parameter, drawn by the kernel into the exported sheets and reproduced by the CLI from the recipe reference',
      open: '',
    },
    {
      id: 'plates',
      file: 'src/adapters/plates.ts',
      native: 'pixel-renderer renderPlate, contactSheet, opaqueBox',
      native_present: has(renderer, 'renderPlate', 'contactSheet', 'opaqueBox'),
      wired: true,
      today: 'the A/B deck is renderPlate (12x to 14x, shared crop); the enlarged focus view is contactSheet of one cell',
      open: 'B comes from RGBA (a pinned sheet or a PNG on disk), so A/B plates show the diffuse layer with the emission overlay off',
    },
    {
      id: 'ring_gif',
      file: 'src/adapters/ringGif.ts',
      native: 'pixel-renderer ringGif, RING_SLOTS, ringDelays',
      native_present: has(renderer, 'ringGif', 'RING_SLOTS', 'ringDelays'),
      wired: true,
      today: 'the Review deck encodes the ring GIF of the bench sheet with ringGif in the kernel and offers it as a file; the on-canvas player uses RING_SLOTS',
      open: '',
    },
    {
      id: 'looks',
      file: 'src/adapters/looks.ts',
      native: 'pixel-renderer LOOKS',
      native_present: has(renderer, 'LOOKS'),
      wired: true,
      today: 'the five looks of LOOKS are selectable (the look recipe parameter and the preset preview)',
      open: '',
    },
    {
      id: 'sheet_stream',
      file: 'src/adapters/sheetStream.ts',
      native: 'pixel-renderer renderCellWith, resolvePatches, decideStrokeModes, exportSheet',
      native_present: has(renderer, 'renderCellWith', 'resolvePatches', 'decideStrokeModes', 'exportSheet'),
      wired: true,
      today: 'cells are streamed with renderCellWith (the job options and applied patch edits), then exportSheet renders the files; the kernel compares every streamed cell with the exported sheet',
      open: 'exportSheet has no per-cell callback and takes no finished cells, so each sheet is rendered twice',
    },
    {
      id: 'portrait',
      file: 'src/adapters/portrait.ts',
      native: 'pixel-renderer renderPortrait, syntheticFaceLandmarks, landmarksFromMediaPipe',
      native_present: has(renderer, 'renderPortrait', 'syntheticFaceLandmarks', 'landmarksFromMediaPipe'),
      wired: true,
      today: 'Portrait Forge renders a 160 x 160 portrait with renderPortrait: from the captured face landmarks (landmarksFromMediaPipe) or, with no captured face, from syntheticFaceLandmarks, and says which',
      open: 'no real face has been captured on the build machine: the capture path is tested with landmark sets in tracker form and with the real FaceLandmarker\'s landmarks of a drawn face, not with a camera picture of a person',
    },
    {
      id: 'mocap_pipeline',
      file: 'src/adapters/mocapPipeline.ts',
      native: 'mocap-bridge runPipeline, captureLandmarks, synthWalkTruth',
      native_present: has(mocap, 'runPipeline', 'captureLandmarks', 'synthWalkTruth'),
      wired: true,
      today: 'the mocap_walk recipe solves a capture with runPipeline; the Curve Lab draws its raw (stage 4) and filtered (stage 5) effector curves, picked keys and stage diagnostics',
      open: 'the capture is mocap-bridge\'s synthetic one (there is no recorded footage on the build machine); webcam capture into the lab is not built',
    },
    {
      id: 'key_overrides',
      file: 'src/adapters/keyOverrides.ts',
      native: 'mocap-bridge applyKeyOverrides',
      native_present: has(mocap, 'applyKeyOverrides'),
      wired: true,
      today: 'pin, move and retime made in the Curve Lab are the ko recipe parameter of mocap_walk and are applied by applyKeyOverrides',
      open: '',
    },
    {
      id: 'mediapipe_vendor',
      file: 'src/adapters/mediapipeVendor.ts',
      native: 'packages/mocap-bridge/vendor/mediapipe/ served at /vendor/mediapipe/',
      native_present: null,
      wired: true,
      today: 'the MediaPipe Worker loads the vendored bundle from this origin; presence is checked at run time by the worker (HEAD per file) and reported by /api/session',
      open: '',
    },
  ];
}
