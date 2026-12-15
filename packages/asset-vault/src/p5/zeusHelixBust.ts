/**
 * Legacy alias for the Founder Atelier Bust (`visual.props.founder_atelier_bust`).
 * Redirects all palette, mesh, and G-buffer calls directly to `founderAtelierBust.ts` with zero
 * legacy mythic bust geometry. Browser-clean; detMath only.
 */
import type { Mesh } from '../p1/mesh.ts';
import { FOUNDER_PALETTE, buildFounderAtelierBust, rasterizeFounderBustGbuffer } from './founderAtelierBust.ts';
import type { KitGbuffer, Rgb } from './raster.ts';

export const ZEUS_PALETTE: readonly Rgb[] = FOUNDER_PALETTE;

export function buildZeusHelixBust(): readonly Mesh[] {
  return buildFounderAtelierBust();
}

export function rasterizeZeusBustGbuffer(w: number, h: number, opts: { yawRad?: number; pitchRad?: number; cameraWidth?: number } = {}): KitGbuffer {
  return rasterizeFounderBustGbuffer(w, h, opts);
}
