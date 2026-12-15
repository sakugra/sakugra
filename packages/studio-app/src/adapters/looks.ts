/**
 * ADAPTER: the look list.
 *
 * Native: `LOOKS` of `@sakugra/pixel-renderer` (sakugra_pixel, sakugra_pixel_relit,
 * carved_woodcut, cel_ink, portrait_chiaroscuro). `LOOKS.sakugra_pixel` is the Stage 1
 * `SAKUGRA_PIXEL` object itself, so picking it changes no byte.
 * Pure, no Node or DOM imports.
 */
import { type LookSpec } from '@sakugra/contracts';
import { LOOKS } from '@sakugra/pixel-renderer';

export const LOOKS_SOURCE = 'pixel-renderer LOOKS';
export const DEFAULT_LOOK = 'sakugra_pixel';

/** Look ids in the renderer's own order. */
export const LOOK_IDS: string[] = Object.keys(LOOKS);

export interface LookEntry {
  id: string;
  available: boolean;
  note: string;
  style: string;
  shading_mode: string;
  outline_mode: string;
}

export function listLooks(): LookEntry[] {
  return LOOK_IDS.map((id) => {
    const look = (LOOKS as Record<string, LookSpec>)[id];
    return { id, available: true, note: LOOKS_SOURCE, style: look.style, shading_mode: look.shading_mode, outline_mode: look.outline_mode };
  });
}

export function getLook(id: string): LookSpec {
  if (!Object.prototype.hasOwnProperty.call(LOOKS, id)) throw new Error(`unknown look "${id}" (have: ${LOOK_IDS.join(', ')})`);
  return (LOOKS as Record<string, LookSpec>)[id];
}
