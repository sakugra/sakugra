/**
 * The tracer recipe's own key-pose override (its `ov` parameter): replace one channel value
 * of the synthetic dense walk at one picked key tick before `denseToClip` runs.
 *
 * This is part of the tracer recipe, not an adapter: the tracer's motion is the Stage 1
 * synthetic dense track, which has no capture behind it, so mocap-bridge's Curve Lab
 * overrides (pin, move, retime of a `runPipeline` result) do not apply to it. Those are
 * wired in `adapters/keyOverrides.ts` and used by the `mocap_walk` recipe.
 * Pure data, no Node or DOM imports (it is part of the recipe path).
 */
import { type DenseTrack } from '@sakugra/mocap-bridge';

export interface PoseOverride {
  channel: string;
  /** Index into the picked key list. */
  key: number;
  /** Joint angle, radians. */
  value: number;
}

const ITEM = /^([a-z][a-z0-9_]*):(\d{1,2}):(-?\d+(?:\.\d+)?(?:e-?\d+)?)$/;
/** Largest joint angle an override may set, radians. */
export const OVERRIDE_MAX_RAD = 3.2;
/** Pattern source of the whole `ov` value. */
export const POSE_OVERRIDES_PATTERN = '(?:[a-z][a-z0-9_]*:\\d{1,2}:-?\\d+(?:\\.\\d+)?(?:e-?\\d+)?(?:,(?!$)|$))*';

/** Canonical text form: `channel:key:value` items, sorted, comma separated. Empty string = none. */
export function formatPoseOverrides(list: readonly PoseOverride[]): string {
  const last = new Map<string, PoseOverride>();
  for (const o of list) last.set(`${o.channel}:${o.key}`, o);
  return [...last.values()]
    .sort((a, b) => (a.channel < b.channel ? -1 : a.channel > b.channel ? 1 : a.key - b.key))
    .map((o) => `${o.channel}:${o.key}:${String(o.value)}`)
    .join(',');
}

export function parsePoseOverrides(text: string): PoseOverride[] {
  if (text === '') return [];
  const out: PoseOverride[] = [];
  for (const item of text.split(',')) {
    const m = ITEM.exec(item);
    if (!m) throw new Error(`bad key override "${item}" (expected channel:key:value)`);
    const value = Number(m[3]);
    if (!Number.isFinite(value) || Math.abs(value) > OVERRIDE_MAX_RAD) throw new Error(`key override "${item}": value must be within +-${OVERRIDE_MAX_RAD} rad`);
    out.push({ channel: m[1], key: Number(m[2]), value });
  }
  return out;
}

/** A copy of `dense` with the overrides written at the picked key ticks. `dense` is not modified. */
export function applyPoseOverrides(dense: DenseTrack, keyTicks: readonly number[], overrides: readonly PoseOverride[]): DenseTrack {
  if (overrides.length === 0) return dense;
  const channels: Record<string, Float64Array> = {};
  for (const name of Object.keys(dense.channels)) channels[name] = dense.channels[name].slice();
  for (const o of overrides) {
    if (!channels[o.channel]) throw new Error(`key override: unknown channel "${o.channel}"`);
    if (o.key < 0 || o.key >= keyTicks.length) throw new Error(`key override: key ${o.key} is outside 0..${keyTicks.length - 1}`);
    channels[o.channel][keyTicks[o.key]] = o.value;
  }
  return { tick_ms: dense.tick_ms, period_ms: dense.period_ms, channels };
}
