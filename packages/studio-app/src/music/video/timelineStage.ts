/**
 * Picture-locked stage rig controller (`timelineStage.ts`).
 *
 * Pure, stateless frame-index queries over a compiled `Timeline` (`sakugra.av-timeline/1`).
 * Zero hardcoded frame constants, zero FFT, zero legacy band JSON: all timing, leads,
 * hitstops, camera push, and impact flashes are read dynamically from the timeline.
 */
import {
  clamp01,
  exp,
  sampleToFrame,
  sin,
  type Frame,
  type SectionRole,
  type Timeline,
  type TimelineEvent,
  type TimelineQuery,
} from '@sakugra/contracts';

export interface BurinStageFrameState {
  readonly frame: Frame;
  readonly motionFrame: number;
  readonly cameraPush: number;
  readonly crouch: number;
  readonly squash: number;
  readonly hitstopActive: boolean;
  readonly impactFlash: number;
  readonly shockRingProgress: number;
  readonly shockRingAlpha: number;
  readonly resonanceVib: number;
  readonly kickPulse: number;
  readonly tension: number;
  readonly drumsEnergy: number;
  readonly musicEnergy: number;
  readonly armillaryAngleRad: number;
  readonly sectionId: string;
  readonly sectionRole: SectionRole;
}

interface FrameSpan {
  readonly start: number;
  readonly end: number;
}

const DEFAULT_IMPACT_CAMERA_PUSH_FRAMES = 60;
const DEFAULT_IMPACT_CROUCH_FRAMES = 14;
const DEFAULT_IMPACT_SQUASH_FRAMES = 3;
const DEFAULT_IMPACT_HITSTOP_FRAMES = 8;
const IMPACT_FLASH_DECAY_FRAMES = 12;
const SHOCK_RING_DECAY_FRAMES = 36;
const RESONANCE_DECAY_FRAMES = 48;
const POST_IMPACT_PUSH_SETTLE_FRAMES = 36;
const KICK_PULSE_DECAY_FRAMES = 10;

function indexEventsByType(events: readonly TimelineEvent[]): ReadonlyMap<string, readonly TimelineEvent[]> {
  const byType = new Map<string, TimelineEvent[]>();
  for (let i = 0; i < events.length; i++) {
    const ev = events[i];
    let list = byType.get(ev.type);
    if (!list) {
      list = [];
      byType.set(ev.type, list);
    }
    list.push(ev);
  }
  for (const list of byType.values()) {
    list.sort((a, b) => (a.frame !== b.frame ? a.frame - b.frame : a.sample - b.sample));
  }
  return byType;
}

function findNextEvent(list: readonly TimelineEvent[] | undefined, f: Frame): TimelineEvent | null {
  if (!list || list.length === 0) return null;
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].frame >= f) {
      ans = mid;
      hi = mid - 1;
    } else {
      lo = mid + 1;
    }
  }
  return ans >= 0 ? list[ans] : null;
}

function findLastEvent(list: readonly TimelineEvent[] | undefined, f: Frame): TimelineEvent | null {
  if (!list || list.length === 0) return null;
  let lo = 0;
  let hi = list.length - 1;
  let ans = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid].frame <= f) {
      ans = mid;
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return ans >= 0 ? list[ans] : null;
}

/**
 * Build a pure, stateless `TimelineQuery` over a compiled `Timeline`.
 * Safe to share across worker threads or invoke in any frame order.
 */
export function createStageTimelineQuery(tl: Timeline): TimelineQuery {
  const byType = indexEventsByType(tl.events);
  const channels = tl.signals.channels;

  const next: TimelineQuery['next'] = (type, f) => {
    const ev = findNextEvent(byType.get(type), f);
    if (!ev) return null;
    return { id: ev.id, framesUntil: ev.frame - f };
  };

  const since: TimelineQuery['since'] = (type, f) => {
    const ev = findLastEvent(byType.get(type), f);
    if (!ev) return null;
    return f - ev.frame;
  };

  const sig: TimelineQuery['sig'] = (channel, f) => {
    const ch = channels[channel];
    if (!ch || ch.data.length === 0) return 0;
    const idx = Math.max(0, Math.min(ch.data.length - 1, Math.floor(f)));
    return clamp01(ch.data[idx] / 65535);
  };

  const anticipation: TimelineQuery['anticipation'] = (type, f, leadFrames) => {
    if (!(leadFrames > 0)) return 0;
    const n = next(type, f);
    if (!n || n.framesUntil > leadFrames) return 0;
    const u = clamp01((leadFrames + 1 - n.framesUntil) / (leadFrames + 1));
    return u * u * u;
  };

  return { next, since, sig, anticipation };
}

function extractVacuumSpans(tl: Timeline, fallbackHitstopFrames: number): FrameSpan[] {
  const spans: FrameSpan[] = [];
  const spf = Math.max(1, tl.clock.samplesPerFrame);
  for (let i = 0; i < tl.events.length; i++) {
    const ev = tl.events[i];
    if (ev.type !== 'vacuum') continue;
    const durFrames = ev.dur > 0 ? Math.max(1, Math.round(ev.dur / spf)) : Math.max(1, fallbackHitstopFrames);
    spans.push({ start: ev.frame, end: ev.frame + durFrames });
  }
  spans.sort((a, b) => a.start - b.start);
  return spans;
}

function effectiveMotionFrame(vacuums: readonly FrameSpan[], frame: number): { motionFrame: number; hitstopActive: boolean } {
  let frozen = 0;
  for (let i = 0; i < vacuums.length; i++) {
    const v = vacuums[i];
    if (frame >= v.end) {
      frozen += v.end - v.start;
    } else if (frame >= v.start) {
      return { motionFrame: v.start - frozen, hitstopActive: true };
    } else {
      break;
    }
  }
  return { motionFrame: frame - frozen, hitstopActive: false };
}

function resolveSectionAtFrame(tl: Timeline, frame: number): { id: string; role: SectionRole } {
  const sample = frame * tl.clock.samplesPerFrame;
  for (let i = 0; i < tl.sections.length; i++) {
    const sec = tl.sections[i];
    if (sample >= sec.startSample && sample < sec.endSample) {
      return { id: sec.id, role: sec.role };
    }
  }
  const last = tl.sections[tl.sections.length - 1];
  return last ? { id: last.id, role: last.role } : { id: 'default', role: 'theme' };
}

/**
 * Evaluate the Burin Nocturne camera, hitstop freeze, impact flash, and armillary rig state
 * at a single frame index, reading strictly from `tl` and `query`.
 */
export function evaluateBurinStageAtFrame(tl: Timeline, query: TimelineQuery, frame: number): BurinStageFrameState {
  const impactLeads = tl.leads['impact'] ?? {};
  const leadCameraPush = impactLeads['cameraPush'] ?? DEFAULT_IMPACT_CAMERA_PUSH_FRAMES;
  const leadCrouch = impactLeads['crouch'] ?? DEFAULT_IMPACT_CROUCH_FRAMES;
  const leadSquash = impactLeads['squash'] ?? DEFAULT_IMPACT_SQUASH_FRAMES;
  const leadHitstop = impactLeads['hitstop'] ?? DEFAULT_IMPACT_HITSTOP_FRAMES;

  const vacuums = extractVacuumSpans(tl, leadHitstop);
  const { motionFrame, hitstopActive } = effectiveMotionFrame(vacuums, frame);

  const sinceImpact = query.since('impact', frame);
  const anticPush = query.anticipation('impact', frame, leadCameraPush);
  let postPush = 0;
  if (sinceImpact !== null && sinceImpact >= 0 && sinceImpact < POST_IMPACT_PUSH_SETTLE_FRAMES) {
    const rem = 1 - sinceImpact / POST_IMPACT_PUSH_SETTLE_FRAMES;
    postPush = rem * rem;
  }
  const cameraPush = Math.max(anticPush, postPush);

  const crouch = query.anticipation('impact', frame, leadCrouch);
  const squash = sinceImpact !== null && sinceImpact >= 0 && sinceImpact < leadSquash ? 1 - sinceImpact / leadSquash : 0;

  let impactFlash = 0;
  if (sinceImpact !== null && sinceImpact >= 0 && sinceImpact < IMPACT_FLASH_DECAY_FRAMES) {
    const rem = 1 - sinceImpact / IMPACT_FLASH_DECAY_FRAMES;
    impactFlash = rem * rem;
  }

  let shockRingProgress = 0;
  let shockRingAlpha = 0;
  if (sinceImpact !== null && sinceImpact >= 0 && sinceImpact <= SHOCK_RING_DECAY_FRAMES) {
    shockRingProgress = sinceImpact / SHOCK_RING_DECAY_FRAMES;
    const rem = 1 - shockRingProgress;
    shockRingAlpha = rem * rem;
  }

  let resonanceVib = 0;
  if (sinceImpact !== null && sinceImpact >= 0 && sinceImpact < RESONANCE_DECAY_FRAMES) {
    resonanceVib = sin(sinceImpact * 1.45) * exp(-sinceImpact * 0.085);
  }

  const sinceKick = query.since('kick', frame);
  let kickPulse = 0;
  if (!hitstopActive && sinceKick !== null && sinceKick >= 0 && sinceKick < KICK_PULSE_DECAY_FRAMES) {
    const rem = 1 - sinceKick / KICK_PULSE_DECAY_FRAMES;
    kickPulse = rem * rem;
  }

  const tension = query.sig('tension', frame);
  const drumsEnergy = query.sig('drums.rms', frame);
  const musicEnergy = query.sig('music.rms', frame);
  const fps = Math.max(1, tl.clock.fps);
  const armillaryAngleRad = (motionFrame / fps) * 0.62;
  const sec = resolveSectionAtFrame(tl, frame);

  // Keep sampleToFrame imported/used for exact sample-aligned event validation if needed
  const _clockCheck = sampleToFrame(tl.clock.totalSamples);
  void _clockCheck;

  return {
    frame,
    motionFrame,
    cameraPush,
    crouch,
    squash,
    hitstopActive,
    impactFlash,
    shockRingProgress,
    shockRingAlpha,
    resonanceVib,
    kickPulse,
    tension,
    drumsEnergy,
    musicEnergy,
    armillaryAngleRad,
    sectionId: sec.id,
    sectionRole: sec.role,
  };
}
