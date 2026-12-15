/**
 * Picture-locked timeline query interface (`createTimelineQuery`) for 60 fps frame workers.
 *
 * All queries are pure functions of the frame index `f`, ensuring chunked frame workers
 * produce bit-identical results across worker counts and machines.
 */
import { clamp, type Frame, type Timeline, type TimelineEvent, type TimelineQuery } from '@sakugra/contracts';

/** Create a fast, pure `TimelineQuery` reader over a compiled `Timeline`. */
export function createTimelineQuery(tl: Timeline): TimelineQuery {
  const byType = new Map<string, TimelineEvent[]>();
  for (let i = 0; i < tl.events.length; i++) {
    const ev = tl.events[i];
    let list = byType.get(ev.type);
    if (!list) {
      list = [];
      byType.set(ev.type, list);
    }
    list.push(ev);
  }
  for (const list of byType.values()) {
    list.sort((a, b) => a.frame - b.frame || a.sample - b.sample);
  }

  const next = (type: string, f: Frame): { readonly id: string; readonly framesUntil: number } | null => {
    const list = byType.get(type);
    if (!list || list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid].frame >= f) {
        ans = mid;
        hi = mid - 1;
      } else {
        lo = mid + 1;
      }
    }
    if (ans < 0) return null;
    const ev = list[ans];
    return { id: ev.id, framesUntil: ev.frame - f };
  };

  const since = (type: string, f: Frame): number | null => {
    const list = byType.get(type);
    if (!list || list.length === 0) return null;
    let lo = 0;
    let hi = list.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >>> 1;
      if (list[mid].frame <= f) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (ans < 0) return null;
    return f - list[ans].frame;
  };

  const sig = (channel: string, f: Frame): number => {
    const ch = tl.signals.channels[channel];
    if (!ch || ch.data.length === 0) return 0;
    const idx = Math.max(0, Math.min(ch.data.length - 1, Math.floor(f)));
    return clamp(ch.data[idx] / 65535, 0, 1);
  };

  const anticipation = (type: string, f: Frame, leadFrames: number): number => {
    if (!(leadFrames > 0)) return 0;
    const upcoming = next(type, f);
    if (!upcoming) return 0;
    if (upcoming.framesUntil < 0 || upcoming.framesUntil > leadFrames) return 0;
    const u = clamp(1 - upcoming.framesUntil / leadFrames, 0, 1);
    return u * u * u;
  };

  return { next, since, sig, anticipation };
}
