import { editEventSpan, type EditEventSpec, type PosterRgb } from '@sakugra/contracts';
import { FILM_INK, FILM_PAPER } from './filmTimeline.ts';
import { sampleSignalAudio, type SignalAudioEnvelopes } from './signalCoupling.ts';

export type VisualSilenceLayers = Readonly<Record<string, Uint8Array | { readonly rgba: Uint8Array }>>;

function transientAtPunch(event: Extract<EditEventSpec, { kind: 'blackout_punch' }>, audio: SignalAudioEnvelopes | undefined): number {
  return event.trigger ? sampleSignalAudio(audio, event.trigger.audioSourceId, 'audio_transient', event.fromFrame) : 0;
}

/** Inputs read by triggered blackouts, including a hold whose onset precedes this shot. */
export function blackoutTriggerInputs(
  events: readonly EditEventSpec[] | undefined, fromFrame: number, toFrame: number, audio: SignalAudioEnvelopes | undefined,
): number[] {
  return (events ?? []).flatMap((event) => {
    if (event.kind !== 'blackout_punch' || !event.trigger) return [];
    const [from, to] = editEventSpan(event);
    return from <= toFrame && to >= fromFrame ? [transientAtPunch(event, audio)] : [];
  });
}

function hexRgb(hex: string): PosterRgb {
  const rgb = Number.parseInt(hex, 16);
  return [rgb >>> 16, (rgb >>> 8) & 255, rgb & 255];
}

function solid(size: number, rgb: PosterRgb): Uint8Array {
  const out = new Uint8Array(size);
  for (let i = 0; i < size; i += 4) {
    out[i] = rgb[0];
    out[i + 1] = rgb[1];
    out[i + 2] = rgb[2];
    out[i + 3] = 255;
  }
  return out;
}

function polarityFlip(src: Uint8Array, event: Extract<EditEventSpec, { kind: 'polarity_flip' }>): Uint8Array {
  if (event.mode === 'solid_ink') {
    const out = solid(src.length, event.inkHex === undefined ? FILM_INK : hexRgb(event.inkHex));
    for (let i = 3; i < out.length; i += 4) out[i] = 255 - src[i];
    return out;
  }
  // Print a chromatic negative on an opaque plate. RGB under transparent pixels has no effect.
  const paper = event.mode === 'paper_white';
  const background = paper ? FILM_PAPER : FILM_INK;
  const out = new Uint8Array(src.length);
  for (let i = 0; i < src.length; i += 4) {
    const alpha = src[i + 3] / 255;
    for (let c = 0; c < 3; c++) {
      const inverted = (255 - src[i + c]) / 255;
      const negative = paper ? FILM_PAPER[c] * inverted : FILM_INK[c] + (255 - FILM_INK[c]) * inverted;
      out[i + c] = Math.round(background[c] + (negative - background[c]) * alpha);
    }
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Apply inclusive edit spans without changing the input buffers. Blackouts cover the whole
 * stack, with the last active blackout supplying the color. Other edits run in lane order.
 * An A/B hold keeps the current image if its selected layer is unavailable.
 */
export function applyVisualSilenceEvents(
  rgba: Uint8Array, w: number, h: number, frame: number, events: readonly EditEventSpec[],
  layerBuffers?: VisualSilenceLayers, audio?: SignalAudioEnvelopes,
): Uint8Array {
  if (!Number.isSafeInteger(w) || !Number.isSafeInteger(h) || w < 1 || h < 1 || rgba.length !== w * h * 4) {
    throw new RangeError(`visual silence: invalid RGBA dimensions ${w}x${h}`);
  }
  const active = events.filter((event) => {
    const [from, to] = editEventSpan(event);
    return frame >= from && frame <= to;
  });
  const blackout = active.findLast((event): event is Extract<EditEventSpec, { kind: 'blackout_vacuum' | 'blackout_punch' }> =>
    event.kind === 'blackout_vacuum' || (
      event.kind === 'blackout_punch' && (!event.trigger || transientAtPunch(event, audio) >= event.trigger.minTransient)
    ));
  if (blackout) return solid(rgba.length, blackout.colorHex === undefined ? [0, 0, 0] : hexRgb(blackout.colorHex));

  let out = rgba;
  for (const event of active) {
    if (event.kind === 'polarity_flip') out = polarityFlip(out, event);
    if (event.kind !== 'ab_contrast_hold') continue;
    const id = frame < event.splitFrame ? event.rawLayerId : event.styledLayerId;
    const layer = layerBuffers && Object.hasOwn(layerBuffers, id) ? layerBuffers[id] : undefined;
    if (!layer) continue;
    const pixels = layer instanceof Uint8Array ? layer : layer.rgba;
    if (pixels.length !== rgba.length) throw new RangeError(`visual silence: layer ${id} has the wrong RGBA size`);
    out = new Uint8Array(pixels);
    // A one-texel registration rule marks only the swap frame.
    if (frame === event.splitFrame && w > 1) {
      const x = Math.floor(w / 2);
      for (let y = 0; y < h; y++) {
        out.set(FILM_INK, (y * w + x) * 4);
        out[(y * w + x) * 4 + 3] = 255;
      }
    }
  }
  return out;
}
