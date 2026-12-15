/** Standard options every showcase `render(width, height, opts)` may honour (multi-aspect reels, clean plates, audio-reactive cuts). */
export interface ShowcaseRenderOptions {
  /** `cover` (default) fills the frame and crops the 4:3 reference; `contain` shows the whole reference and extends the scene. */
  readonly aspectMode?: 'cover' | 'contain';
  /** `false` suppresses corner HUD chrome (registration marks, rulers, plate codes). */
  readonly hud?: boolean;
  /** Zoom about the reference centre; pan in reference-frame px. */
  readonly cam?: { readonly zoom?: number; readonly panX?: number; readonly panY?: number };
  /** Normalised 0..1 audio band energies for audio-reactive showcases. */
  readonly audioEnergy?: { readonly subBass?: number; readonly body?: number; readonly transient?: number };
  /** Optional 4-stage Glass-Box pass peel for Studio UI and Aura Slideshow reels (`'print'` = full render). */
  readonly passPeel?: 'base_tone' | 'normals_shadow' | 'geometry' | 'print';
}

/** Pixel -> reference-frame mapping: `x = ox + (i + 0.5) * s`, `y = oy + (j + 0.5) * s`. */
export interface ShowcaseView {
  readonly s: number;
  readonly ox: number;
  readonly oy: number;
}

/** One uniform scale on both axes, so 9:16, 1:1 and 16:9 frames never stretch circles into ovals. */
export function showcaseView(width: number, height: number, opts: ShowcaseRenderOptions = {}, refW = 320, refH = 240): ShowcaseView {
  const fit = opts.aspectMode === 'contain' ? Math.max : Math.min;
  const s = fit(refW / width, refH / height) / Math.max(1e-3, opts.cam?.zoom ?? 1);
  return { s, ox: refW / 2 + (opts.cam?.panX ?? 0) - (width * s) / 2, oy: refH / 2 + (opts.cam?.panY ?? 0) - (height * s) / 2 };
}
