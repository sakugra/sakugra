/**
 * Sakugra v4.1 Multi-Shot Cinema Sequencer Evaluator, Validator & Merkle Cache Contract
 * (`cinemaSequence.ts`). Pure browser-safe TypeScript, zero host built-in imports, `detMath` only, LF-only.
 */
import { getCartridgeRosterEntry, routeCartridgeForIntent } from './cartridgeRoster.ts';
import {
  CINEMA_MAX_ACCENT_CARTRIDGES,
  CINEMA_MIN_HERO_SETTLE_FRAMES,
  CINEMA_SEQUENCE_SCHEMA_VERSION,
  CINEMA_SHOT_BACKENDS,
  CINEMA_SHOT_MERKLE_VERSION,
  CINEMA_TRANSITIONS,
  CINEMA_TRANSITION_DEFAULT_FRAMES,
  type CinemaAudioSignalEnvelope,
  type CinemaCameraEase,
  type CinemaCameraTrack,
  type CinemaSequenceDoc,
  type CinemaSequenceShot,
  type CinemaSequenceTimelineSummary,
  type CinemaShotMotionProfile,
  type EvaluatedCinemaSequenceCamera,
} from './cinemaSequenceTypes.ts';
import { clamp, clamp01, type Vec3 } from './detMath.ts';
import { canonicalJson } from './music/receipt.ts';
import { SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, frameToSample, sampleToFrame } from './music/time.ts';
import { sha256Hex, utf8 } from './sha256.ts';
import { STYLE_CARTRIDGES, resolveStyleCartridge } from './styleCartridges.ts';

export * from './cinemaSequenceTypes.ts';

/** Compute deterministic 60 fps beat and bar frames on the exact 48 kHz / 800 spf integer clock. */
export function computeCinemaBeatGridFrames(
  bpm: number,
  durationFrames: number,
  timeSigNumerator = 4,
  offsetFrames = 0,
): { readonly beatFrames: number[]; readonly barFrames: number[] } {
  const safeBpm = clamp(Number.isFinite(bpm) ? bpm : 120, 40, 240);
  const beatsPerBar = Math.max(1, Math.round(timeSigNumerator));
  const samplesPerBeat = (60 * SAMPLE_RATE) / safeBpm;
  const offsetSamples = frameToSample(Math.max(0, Math.round(offsetFrames)));
  const beatFrames: number[] = [];
  const barFrames: number[] = [];
  let lastBeat = -1;
  for (let b = 0; ; b++) {
    const f = sampleToFrame(Math.floor(offsetSamples + b * samplesPerBeat));
    if (f >= durationFrames) break;
    if (f !== lastBeat) {
      beatFrames.push(f);
      if (b % beatsPerBar === 0) barFrames.push(f);
      lastBeat = f;
    }
  }
  return { beatFrames, barFrames };
}

/** Minimum-jerk quintic timing curve: zero velocity and zero acceleration at both endpoints. */
export function minimumJerkEase(u: number): number {
  const t = clamp01(u);
  const t2 = t * t;
  return t2 * t * (10 + t * (-15 + 6 * t));
}

/**
 * Solve natural cubic spline second derivatives `M[0..n-1]` (C2 continuous across all interior knots)
 * via Thomas's tridiagonal algorithm using pure IEEE-754 `+ - * /` only.
 */
export function solveNaturalCubicSplineM(xs: readonly number[], ys: readonly number[]): Float64Array {
  const n = xs.length;
  const M = new Float64Array(n);
  if (n <= 2) return M;
  const m = n - 2;
  const a = new Float64Array(m);
  const b = new Float64Array(m);
  const c = new Float64Array(m);
  const d = new Float64Array(m);
  for (let k = 0; k < m; k++) {
    const i = k + 1;
    const hPrev = xs[i] - xs[i - 1];
    const hNext = xs[i + 1] - xs[i];
    a[k] = hPrev;
    b[k] = 2 * (hPrev + hNext);
    c[k] = hNext;
    d[k] = 6 * ((ys[i + 1] - ys[i]) / hNext - (ys[i] - ys[i - 1]) / hPrev);
  }
  for (let k = 1; k < m; k++) {
    const factor = a[k] / b[k - 1];
    b[k] -= factor * c[k - 1];
    d[k] -= factor * d[k - 1];
  }
  M[m] = d[m - 1] / b[m - 1];
  for (let k = m - 2; k >= 0; k--) {
    M[k + 1] = (d[k] - c[k] * M[k + 2]) / b[k];
  }
  return M;
}

/** Evaluate a C2 natural cubic spline with precomputed second derivatives `M` at parameter `x`. */
export function evalNaturalCubicSpline(
  xs: readonly number[],
  ys: readonly number[],
  M: Float64Array,
  x: number,
): number {
  const n = xs.length;
  if (n === 1 || x <= xs[0]) return ys[0];
  if (x >= xs[n - 1]) return ys[n - 1];
  let i = 0;
  while (i < n - 2 && x >= xs[i + 1]) i++;
  const h = xs[i + 1] - xs[i];
  const dx0 = x - xs[i];
  const dx1 = xs[i + 1] - x;
  return (
    (M[i] * dx1 * dx1 * dx1) / (6 * h) +
    (M[i + 1] * dx0 * dx0 * dx0) / (6 * h) +
    (ys[i] / h - (M[i] * h) / 6) * dx1 +
    (ys[i + 1] / h - (M[i + 1] * h) / 6) * dx0
  );
}

/**
 * Evaluate a C2-smooth camera track with paired eased spacing (minimum-jerk quintic)
 * and enforced settle holds at the tail of the shot.
 */
export function evalCinemaCameraTrack(
  track: CinemaCameraTrack,
  localFrame: number,
  shotFrames: number,
  beatImpulse = 0,
): EvaluatedCinemaSequenceCamera {
  const up: Vec3 = track.up ? [track.up[0], track.up[1], track.up[2]] : [0, 1, 0];
  if (!track.keyframes.length) {
    return { localFrame, pos: [0, 1.4, 4.2], target: [0, 0.7, 0], up, fovDeg: 42, rollDeg: 0, inSettleHold: false };
  }
  const sorted = [...track.keyframes].sort((a, b) => a.frame - b.frame);
  const clampedFrame = clamp(localFrame, 0, Math.max(0, shotFrames - 1));
  const holdFrames = Math.max(0, Math.min(Math.max(0, shotFrames - 1), Math.round(track.settleHoldFrames ?? 0)));
  const activeEndFrame = Math.max(0, shotFrames - 1 - holdFrames);
  const inSettleHold = holdFrames > 0 && clampedFrame >= activeEndFrame;

  if (sorted.length === 1) {
    const k = sorted[0];
    const imp = inSettleHold ? 0 : clamp(beatImpulse, -1, 1);
    return {
      localFrame: clampedFrame,
      pos: [k.pos[0], k.pos[1] + imp * 0.03, k.pos[2]],
      target: [k.target[0], k.target[1], k.target[2]],
      up,
      fovDeg: clamp(k.fovDeg ?? 42, 12, 130),
      rollDeg: k.rollDeg ?? 0,
      inSettleHold,
    };
  }

  const firstF = sorted[0].frame;
  const lastF = sorted[sorted.length - 1].frame;
  const keySpan = Math.max(1, lastF - firstF);
  let uNorm = activeEndFrame <= 0 ? 1 : clamp01(clampedFrame / activeEndFrame);
  const primaryEase: CinemaCameraEase = sorted[0].ease ?? 'c2_spline';
  if (primaryEase === 'hold') uNorm = clampedFrame >= lastF ? 1 : 0;
  else if (primaryEase === 'minimum_jerk' || primaryEase === 'c2_spline') uNorm = minimumJerkEase(uNorm);
  else if (primaryEase === 'ease_in_out') uNorm = uNorm * uNorm * (3 - 2 * uNorm);

  const overshoot = clamp(track.overshootPct ?? 0, 0, 0.12);
  let sampleFrame = inSettleHold ? lastF : firstF + uNorm * keySpan;
  if (!inSettleHold && overshoot > 0 && uNorm > 0.72 && uNorm < 1) {
    const phase = (uNorm - 0.72) / 0.28;
    sampleFrame = clamp(sampleFrame + overshoot * 4 * phase * (1 - phase) * keySpan * 0.2, firstF, lastF);
  }

  const xs = sorted.map((k, idx) => (idx > 0 && k.frame <= sorted[idx - 1].frame ? sorted[idx - 1].frame + 1e-4 : k.frame));
  const channels = [
    sorted.map((k) => k.pos[0]), sorted.map((k) => k.pos[1]), sorted.map((k) => k.pos[2]),
    sorted.map((k) => k.target[0]), sorted.map((k) => k.target[1]), sorted.map((k) => k.target[2]),
    sorted.map((k) => k.fovDeg ?? 42), sorted.map((k) => k.rollDeg ?? 0),
  ];
  const vals = channels.map((ys) => evalNaturalCubicSpline(xs, ys, solveNaturalCubicSplineM(xs, ys), sampleFrame));
  const impulse = inSettleHold ? 0 : clamp(beatImpulse, -1, 1);

  return {
    localFrame: clampedFrame,
    pos: [vals[0], vals[1] + impulse * 0.035, vals[2] - impulse * 0.04],
    target: [vals[3], vals[4], vals[5]],
    up,
    fovDeg: clamp(vals[6] - impulse * 0.6, 12, 130),
    rollDeg: vals[7] + impulse * 0.35,
    inSettleHold,
  };
}

/** Measure peak discrete 2nd-difference acceleration and terminal settle frames on a camera track. */
export function auditCameraSplineMotion(track: CinemaCameraTrack, shotFrames: number): {
  readonly maxAccelStep: number;
  readonly settledTailFrames: number;
  readonly hasMidMotionKink: boolean;
} {
  const frames = Math.max(1, shotFrames);
  const samples = Array.from({ length: frames }, (_, f) => evalCinemaCameraTrack(track, f, frames, 0));
  let maxAccelStep = 0;
  for (let i = 1; i < frames - 1; i++) {
    const p0 = samples[i - 1].pos, p1 = samples[i].pos, p2 = samples[i + 1].pos;
    const ax = p2[0] - 2 * p1[0] + p0[0], ay = p2[1] - 2 * p1[1] + p0[1], az = p2[2] - 2 * p1[2] + p0[2];
    const mag = Math.sqrt(ax * ax + ay * ay + az * az);
    if (mag > maxAccelStep) maxAccelStep = mag;
  }
  const last = samples[frames - 1].pos;
  let settledTailFrames = 1;
  for (let i = frames - 2; i >= 0; i--) {
    const p = samples[i].pos;
    if (Math.sqrt((p[0] - last[0]) ** 2 + (p[1] - last[1]) ** 2 + (p[2] - last[2]) ** 2) <= 1e-6) settledTailFrames++;
    else break;
  }
  return {
    maxAccelStep: Math.round(maxAccelStep * 100000) / 100000,
    settledTailFrames,
    hasMidMotionKink: maxAccelStep > 0.25,
  };
}

export interface CinemaSequenceValidationResult {
  readonly ok: boolean;
  readonly errors: readonly string[];
  readonly warnings: readonly string[];
}

export function resolveSequenceCartridgeCode(idOrCode: string): { id: string; code: string } | null {
  const trimmed = idOrCode.trim();
  const byDirect = resolveStyleCartridge(trimmed);
  if (byDirect) return { id: byDirect.id, code: byDirect.shortCode.slice(0, 3) };
  const upper = trimmed.toUpperCase();
  const byCode = STYLE_CARTRIDGES.find((c) => c.shortCode.slice(0, 3).toUpperCase() === upper);
  if (byCode) return { id: byCode.id, code: byCode.shortCode.slice(0, 3) };
  const routed = routeCartridgeForIntent(trimmed, 'any', { allowRawOverride: true });
  const spec = resolveStyleCartridge(routed.effectiveId);
  return spec ? { id: spec.id, code: spec.shortCode.slice(0, 3) } : null;
}

export function validateCinemaSequenceDoc(doc: CinemaSequenceDoc): CinemaSequenceValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (doc.schema_version !== CINEMA_SEQUENCE_SCHEMA_VERSION) errors.push(`schema_version must be "${CINEMA_SEQUENCE_SCHEMA_VERSION}"`);
  if (doc.fps !== VIDEO_FPS) errors.push(`fps must be ${VIDEO_FPS}`);
  if (!Number.isInteger(doc.durationFrames) || doc.durationFrames < 1) errors.push('durationFrames must be a positive integer');
  if (!Number.isInteger(doc.width) || doc.width < 64 || doc.width % 2 !== 0) errors.push('width must be an even integer >= 64');
  if (!Number.isInteger(doc.height) || doc.height < 64 || doc.height % 2 !== 0) errors.push('height must be an even integer >= 64');
  if (!doc.shots || doc.shots.length === 0) errors.push('shots must contain at least one shot');

  const arcWords = (doc.soundBrief?.emotionalArc ?? '').trim().split(/\s+/).filter(Boolean);
  if (arcWords.length === 0 || arcWords.length > 7) errors.push(`soundBrief.emotionalArc must be 1..7 words (got ${arcWords.length})`);
  const heroSoundCount = doc.soundBrief?.heroSounds?.length ?? 0;
  if (heroSoundCount < 1 || heroSoundCount > 3) errors.push(`soundBrief.heroSounds must declare 1..3 hero sounds (got ${heroSoundCount})`);
  const climaxPct = doc.durationFrames > 0 ? (doc.soundBrief?.climaxDropFrame ?? -1) / doc.durationFrames : -1;
  if (climaxPct < 0.6 || climaxPct > 0.85) {
    errors.push(`soundBrief.climaxDropFrame (${doc.soundBrief?.climaxDropFrame}) must sit at 60%..85% of durationFrames (${Math.round(climaxPct * 100)}%)`);
  }
  if (doc.beatGrid.climaxDropFrame !== doc.soundBrief.climaxDropFrame) errors.push('beatGrid.climaxDropFrame must match soundBrief.climaxDropFrame');
  if (!Number.isFinite(doc.beatGrid.bpm) || doc.beatGrid.bpm < 40 || doc.beatGrid.bpm > 240) errors.push('beatGrid.bpm must be in 40..240');

  const shotIds = new Set<string>();
  let expectedFrame = 0;
  for (const shot of doc.shots) {
    if (shotIds.has(shot.id)) errors.push(`duplicate shot id "${shot.id}"`);
    shotIds.add(shot.id);
    if (!CINEMA_SHOT_BACKENDS.includes(shot.source.backend)) errors.push(`shot "${shot.id}" has unknown backend`);
    if (!CINEMA_TRANSITIONS.includes(shot.transition.kind)) errors.push(`shot "${shot.id}" has unknown transition`);
    if (shot.fromFrame !== expectedFrame) errors.push(`shot "${shot.id}" starts at frame ${shot.fromFrame}, expected contiguous frame ${expectedFrame}`);
    if (shot.toFrame < shot.fromFrame) errors.push(`shot "${shot.id}" ends before it starts`);
    const shotFrames = shot.toFrame - shot.fromFrame + 1;
    expectedFrame = shot.toFrame + 1;

    const resolvedHero = resolveSequenceCartridgeCode(shot.cartridgeId);
    if (!resolvedHero) {
      errors.push(`shot "${shot.id}" references unknown hero cartridge "${shot.cartridgeId}"`);
    } else {
      const roster = getCartridgeRosterEntry(resolvedHero.id);
      const profile: CinemaShotMotionProfile =
        shot.motionProfile ?? (shot.source.backend === 'proof_plate' ? 'proof_still' : 'cinema_60fps');
      if (profile === 'cinema_60fps' && roster?.motionSuitability === 'still_poster_only') {
        errors.push(`shot "${shot.id}" uses still_poster_only cartridge "${resolvedHero.id}" in cinema_60fps motion`);
      }
      if (profile === 'cinema_60fps' && roster?.motionSuitability === 'accent_optic') {
        errors.push(`shot "${shot.id}" uses accent_optic "${resolvedHero.id}" as solo motion hero`);
      }
    }
    const accents = shot.accentCartridgeIds ?? [];
    if (accents.length > CINEMA_MAX_ACCENT_CARTRIDGES) {
      errors.push(`shot "${shot.id}" exceeds Restraint Law max ${CINEMA_MAX_ACCENT_CARTRIDGES} accents (got ${accents.length})`);
    }
    for (const acc of accents) {
      if (!resolveSequenceCartridgeCode(acc)) errors.push(`shot "${shot.id}" references unknown accent cartridge "${acc}"`);
    }
    if (shot.heroReveal && shotFrames >= CINEMA_MIN_HERO_SETTLE_FRAMES && (shot.camera?.settleHoldFrames ?? 0) < CINEMA_MIN_HERO_SETTLE_FRAMES) {
      errors.push(`hero reveal shot "${shot.id}" must enforce camera.settleHoldFrames >= ${CINEMA_MIN_HERO_SETTLE_FRAMES}`);
    }
  }
  if (doc.shots.length > 0 && expectedFrame !== doc.durationFrames) {
    errors.push(`shots end at frame ${expectedFrame}, expected durationFrames ${doc.durationFrames}`);
  }

  const markerIds = new Set<string>();
  for (const m of doc.hitMarkers) {
    if (markerIds.has(m.id)) errors.push(`duplicate hitMarker id "${m.id}"`);
    markerIds.add(m.id);
    if (!m.communicates || !m.communicates.trim()) errors.push(`hitMarker "${m.id}" missing non-empty communicates note`);
    if (m.frame < 0 || m.frame >= doc.durationFrames) errors.push(`hitMarker "${m.id}" frame ${m.frame} outside 0..${doc.durationFrames - 1}`);
    if (m.vacuumMs !== undefined && (m.vacuumMs < 60 || m.vacuumMs > 200)) {
      errors.push(`hitMarker "${m.id}" vacuumMs ${m.vacuumMs} outside Sound Law S2 window 60..200 ms`);
    }
  }

  for (const b of doc.audioBridges ?? []) {
    if (!shotIds.has(b.shotId)) errors.push(`audioBridge references unknown shotId "${b.shotId}"`);
    if (!Number.isInteger(b.offsetFrames) || b.offsetFrames < 1) errors.push(`audioBridge for "${b.shotId}" requires positive integer offsetFrames`);
  }
  for (const rule of doc.signalCoupling ?? []) {
    for (const sid of rule.shotIds ?? []) {
      if (!shotIds.has(sid)) warnings.push(`signalCoupling "${rule.id}" references unknown shotId "${sid}"`);
    }
  }

  return { ok: errors.length === 0, errors, warnings };
}

function transitionNeedsOutgoingFrame(shot: CinemaSequenceShot): boolean {
  return shot.transition.kind !== 'HARD_CUT' && shot.transition.outgoingBlend !== false;
}

/**
 * Deterministic shot-level Merkle hash so editing one shot never re-renders unchanged shots
 * (and only invalidates the immediately following shot when its entry transition blends outgoing pixels).
 */
export function hashCinemaSequenceShot(
  doc: CinemaSequenceDoc,
  shotIndex: number,
  opts: {
    readonly width?: number;
    readonly height?: number;
    readonly take?: 'A' | 'B';
    readonly audioEnvelopes?: CinemaAudioSignalEnvelope;
  } = {},
): string {
  if (!Number.isInteger(shotIndex) || shotIndex < 0 || shotIndex >= doc.shots.length) {
    throw new RangeError(`hashCinemaSequenceShot: shotIndex ${shotIndex} out of range`);
  }
  const shot = doc.shots[shotIndex];
  const prev = shotIndex > 0 ? doc.shots[shotIndex - 1] : undefined;
  const activeRules = (doc.signalCoupling ?? []).filter(
    (r) => !r.shotIds || r.shotIds.length === 0 || r.shotIds.includes(shot.id),
  );
  let signalSliceHash: string | undefined;
  if (activeRules.length > 0 && opts.audioEnvelopes) {
    const start = shot.fromFrame, end = shot.toFrame + 1;
    const q = (arr: readonly number[]) => arr.slice(start, end).map((v) => Math.round(v * 10000));
    signalSliceHash = sha256Hex(utf8(canonicalJson({
      sub: q(opts.audioEnvelopes.subBass), tr: q(opts.audioEnvelopes.transient),
      rms: q(opts.audioEnvelopes.rms), bp: q(opts.audioEnvelopes.beatPhase),
    })));
  }
  let referencedShotHash: string | undefined;
  if (shot.source.backend === 'proof_plate' && shot.source.sourceShotId) {
    const srcId = shot.source.sourceShotId;
    const refIdx = doc.shots.findIndex((s) => s.id === srcId);
    if (refIdx >= 0 && refIdx !== shotIndex) referencedShotHash = sha256Hex(utf8(canonicalJson(doc.shots[refIdx])));
  }

  return sha256Hex(utf8(canonicalJson({
    version: CINEMA_SHOT_MERKLE_VERSION,
    width: opts.width ?? doc.width,
    height: opts.height ?? doc.height,
    fps: doc.fps,
    seed: doc.seed,
    take: opts.take ?? 'A',
    shot,
    activeRules,
    signalSliceHash,
    referencedShotHash,
    outgoingShot: prev && transitionNeedsOutgoingFrame(shot)
      ? {
          id: prev.id, toFrame: prev.toFrame, cartridgeId: prev.cartridgeId,
          accentCartridgeIds: prev.accentCartridgeIds, detail: prev.detail, grit: prev.grit,
          environmentMode: prev.environmentMode, characterOnly: prev.characterOnly,
          source: prev.source, camera: prev.camera, takeB: prev.takeB,
        }
      : undefined,
  })));
}

export function hashCinemaSequenceDoc(doc: CinemaSequenceDoc): string {
  return sha256Hex(utf8(canonicalJson(doc)));
}

export function locateCinemaSequenceShot(
  doc: CinemaSequenceDoc,
  frame: number,
): { readonly shot: CinemaSequenceShot; readonly shotIndex: number; readonly localFrame: number; readonly shotFrames: number } {
  if (!Number.isInteger(frame) || frame < 0 || frame >= doc.durationFrames) {
    throw new RangeError(`locateCinemaSequenceShot: frame ${frame} outside 0..${doc.durationFrames - 1}`);
  }
  let lo = 0;
  let hi = doc.shots.length - 1;
  while (lo < hi) {
    const mid = lo + Math.ceil((hi - lo) / 2);
    if (doc.shots[mid].fromFrame <= frame) lo = mid;
    else hi = mid - 1;
  }
  const shot = doc.shots[lo];
  return { shot, shotIndex: lo, localFrame: frame - shot.fromFrame, shotFrames: shot.toFrame - shot.fromFrame + 1 };
}

export function buildCinemaTimelineSummary(
  doc: CinemaSequenceDoc,
  extra: { readonly sightPlateMediaId?: string; readonly wavMediaId?: string } = {},
): CinemaSequenceTimelineSummary {
  const computed = computeCinemaBeatGridFrames(
    doc.beatGrid.bpm, doc.durationFrames, doc.beatGrid.timeSigNumerator ?? 4, doc.beatGrid.offsetFrames ?? 0,
  );
  return {
    schema: doc.schema_version,
    id: doc.id,
    title: doc.title,
    fps: doc.fps,
    width: doc.width,
    height: doc.height,
    durationFrames: doc.durationFrames,
    bpm: doc.beatGrid.bpm,
    climaxDropFrame: doc.beatGrid.climaxDropFrame,
    docSha256: hashCinemaSequenceDoc(doc),
    beatFrames: doc.beatGrid.beatFrames ?? computed.beatFrames,
    barFrames: doc.beatGrid.barFrames ?? computed.barFrames,
    shots: doc.shots.map((s, idx) => {
      const resolved = resolveSequenceCartridgeCode(s.cartridgeId);
      const transFrames = idx === 0
        ? 0
        : Math.min(s.toFrame - s.fromFrame + 1, s.transition.durationFrames ?? CINEMA_TRANSITION_DEFAULT_FRAMES[s.transition.kind]);
      return {
        id: s.id,
        index: idx,
        label: s.label ?? s.id,
        ...(s.act ? { act: s.act } : {}),
        fromFrame: s.fromFrame,
        toFrame: s.toFrame,
        backend: s.source.backend,
        cartridgeId: resolved?.id ?? s.cartridgeId,
        cartridgeCode: resolved?.code ?? s.cartridgeId.slice(0, 3).toUpperCase(),
        accentCartridgeIds: s.accentCartridgeIds ?? [],
        transitionKind: s.transition.kind,
        transitionFrames: transFrames,
        heroReveal: s.heroReveal === true,
        merkleHash: hashCinemaSequenceShot(doc, idx),
        hasTakeB: Boolean(s.takeB),
      };
    }),
    hitMarkers: doc.hitMarkers.map((m) => ({
      id: m.id, frame: m.frame, kind: m.kind,
      ...(m.vacuumMs !== undefined ? { vacuumMs: m.vacuumMs } : {}),
      communicates: m.communicates,
    })),
    audioStems: (doc.audioStems ?? []).map((st) => ({
      id: st.id, kind: st.kind,
      startFrame: st.startFrame ?? 0,
      endFrame: st.endFrame ?? doc.durationFrames - 1,
      label: st.vaultAssetId ?? st.id,
    })),
    audioBridges: doc.audioBridges ?? [],
    ...extra,
  };
}

/** Exact sample count for a sequence length at 48 kHz / 60 fps (`totalFrames * 800`, 0 sample drift). */
export function cinemaSequenceTotalSamples(durationFrames: number): number {
  return Math.max(0, Math.round(durationFrames)) * SAMPLES_PER_FRAME;
}
