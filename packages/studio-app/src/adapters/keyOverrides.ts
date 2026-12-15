/**
 * ADAPTER: Curve Lab key overrides.
 *
 * Native: `applyKeyOverrides` and `KeyOverride` of `@sakugra/mocap-bridge`: `pin` (force a
 * key at a dense tick; the picker re-derives the others around it), `move` (one key to
 * another tick, the rest frozen) and `retime` (a key's `rel_duration`). Pins act first; moves
 * and retimes apply in list order. Stages 1 to 5 of the pipeline are never run again, and an
 * override that cannot be honoured throws.
 * This file holds the text form the overrides take as a recipe parameter (`ko`), so an
 * overridden clip is reproduced from its recipe reference. Pure, no Node or DOM imports.
 */
import { applyKeyOverrides, type KeyOverride, type PipelineResult } from '@sakugra/mocap-bridge';

export type { KeyOverride } from '@sakugra/mocap-bridge';

export const KEY_OVERRIDES_SOURCE = 'mocap-bridge applyKeyOverrides (pin, move, retime)';

const ITEM = /^(?:pin:(\d{1,5})|move:(\d{1,2}):(\d{1,5})|retime:(\d{1,2}):(\d{1,2}))$/;
/** Pattern source of the whole `ko` value. */
export const KEY_OVERRIDES_PATTERN = '(?:(?:pin:\\d{1,5}|move:\\d{1,2}:\\d{1,5}|retime:\\d{1,2}:\\d{1,2})(?:,(?!$)|$))*';

/** Text form: `pin:<tick>`, `move:<key>:<to_tick>`, `retime:<key>:<rel_duration>`, comma separated, in list order. */
export function formatKeyOverrides(list: readonly KeyOverride[]): string {
  return list.map((o) => (o.kind === 'pin' ? `pin:${o.tick}` : o.kind === 'move' ? `move:${o.key}:${o.to_tick}` : `retime:${o.key}:${o.rel_duration}`)).join(',');
}

export function parseKeyOverrides(text: string): KeyOverride[] {
  if (text === '') return [];
  return text.split(',').map((item): KeyOverride => {
    const m = ITEM.exec(item);
    if (!m) throw new Error(`bad key override "${item}" (expected pin:tick, move:key:tick or retime:key:duration)`);
    if (m[1] !== undefined) return { kind: 'pin', tick: Number(m[1]) };
    if (m[2] !== undefined) return { kind: 'move', key: Number(m[2]), to_tick: Number(m[3]) };
    return { kind: 'retime', key: Number(m[4]), rel_duration: Number(m[5]) };
  });
}

/** The pipeline result with `overrides` applied by mocap-bridge. An empty list returns `result` itself. */
export function overridePipeline(result: PipelineResult, overrides: readonly KeyOverride[]): PipelineResult {
  return overrides.length === 0 ? result : applyKeyOverrides(result, [...overrides]);
}
