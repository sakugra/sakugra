import { describe, expect, it } from 'vitest';
import {
  VAULT_ASSET_COUNT,
  VAULT_CATALOG,
  p6,
  renderEscapementTripleTick,
  renderMainspringWindRatchet,
  renderTourbillonEscapementTrain,
} from '../src/index.ts';

const {
  TOURBILLON_GEOM,
  TOURBILLON_PART,
  TOURBILLON_PHASE_EVENTS,
  TOURBILLON_TIMELINE,
  buildTourbillonBridgeMeshes,
  buildTourbillonInternalMeshes,
  evalTourbillonKinematics,
  rasterizeTourbillonGbuffer,
  tourbillonEscapementContactPoint,
} = p6;

describe('Calibre I Swiss Lever Tourbillon vault asset', () => {
  it('registers all 3 horological vault entries cleanly in VAULT_CATALOG (VAULT_ASSET_COUNT total)', () => {
    expect(VAULT_CATALOG).toHaveLength(VAULT_ASSET_COUNT);
    for (const id of [
      'visual.props.tourbillon_escapement',
      'audio.foley.escapement_triple_tick',
      'audio.foley.mainspring_wind_ratchet',
    ]) {
      const entry = VAULT_CATALOG.find((a) => a.id === id);
      expect(entry).toBeDefined();
      expect(entry!.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(entry!.zero_ai_attestation.ai_generated_samples).toBe(0);
    }
  });

  it('maintains exact 4-act kinematics, gear ratios, vacuum freeze, and 3-phase Swiss Lever timing', () => {
    const reveal = evalTourbillonKinematics(120);
    const exploded = evalTourbillonKinematics(420);
    const loupe = evalTourbillonKinematics(750);
    const vacuumA = evalTourbillonKinematics(TOURBILLON_TIMELINE.vacuumStartFrame);
    const vacuumB = evalTourbillonKinematics(TOURBILLON_TIMELINE.vacuumEndFrame);
    const climax = evalTourbillonKinematics(TOURBILLON_TIMELINE.climaxFrame);

    expect(reveal.speedScale).toBe(1);
    expect(reveal.vphEffective).toBe(18_000);
    expect(exploded.explode01).toBeGreaterThan(0.95);
    expect(loupe.speedScale).toBeCloseTo(1 / 12, 4);
    expect(loupe.loupeOpacity01).toBe(1);

    // Exact 8-frame vacuum freeze: zero speed and balance held poised at TDC.
    expect(vacuumA.vacuumActive).toBe(true);
    expect(vacuumB.vacuumActive).toBe(true);
    expect(vacuumA.speedScale).toBe(0);
    expect(vacuumA.balanceRad).toBeCloseTo(vacuumB.balanceRad, 6);
    expect(climax.vacuumActive).toBe(false);
    expect(climax.impulseFlash01).toBeCloseTo(1, 5);

    // Gear train ratios lock deterministically without NaN.
    expect(Math.abs(exploded.thirdWheelRad / exploded.fourthWheelRad)).toBeCloseTo(
      TOURBILLON_GEOM.fourthWheelTeeth / TOURBILLON_GEOM.thirdWheelTeeth,
      6,
    );
    expect(Math.abs(exploded.centerWheelRad / exploded.thirdWheelRad)).toBeCloseTo(
      TOURBILLON_GEOM.thirdWheelTeeth / TOURBILLON_GEOM.centerWheelTeeth,
      6,
    );

    // Emits all 3 micro-phases plus the exact frame-1008 master lock.
    const phases = new Set(TOURBILLON_PHASE_EVENTS.map((e) => e.phase));
    expect(phases.has('unlock')).toBe(true);
    expect(phases.has('impulse')).toBe(true);
    expect(phases.has('drop_lock')).toBe(true);
    expect(TOURBILLON_PHASE_EVENTS.some((e) => e.phase === 'master_lock' && e.frame === TOURBILLON_TIMELINE.climaxFrame)).toBe(true);
  });

  it('builds valid finite 16-part horological meshes and rasterizes a populated G-buffer', () => {
    const state = evalTourbillonKinematics(420);
    const internals = buildTourbillonInternalMeshes(state);
    const bridge = buildTourbillonBridgeMeshes(state);
    expect(internals.length).toBeGreaterThan(10);
    expect(bridge.length).toBeGreaterThanOrEqual(2);

    const seenParts = new Set<number>();
    for (const m of [...internals, ...bridge]) {
      for (let i = 0; i < m.pos.length; i++) expect(Number.isFinite(m.pos[i])).toBe(true);
      for (let i = 0; i < m.part.length; i++) seenParts.add(m.part[i]);
    }
    expect(seenParts.has(TOURBILLON_PART.MAINPLATE)).toBe(true);
    expect(seenParts.has(TOURBILLON_PART.MAINSPRING)).toBe(true);
    expect(seenParts.has(TOURBILLON_PART.ESCAPE_WHEEL)).toBe(true);
    expect(seenParts.has(TOURBILLON_PART.ENTRY_RUBY)).toBe(true);
    expect(seenParts.has(TOURBILLON_PART.EXIT_RUBY)).toBe(true);
    expect(seenParts.has(TOURBILLON_PART.HAIRSPRING)).toBe(true);

    const contact = tourbillonEscapementContactPoint(state);
    expect(contact.world.every(Number.isFinite)).toBe(true);

    const g = rasterizeTourbillonGbuffer(160, 240, state, { layer: 'internals', yawRad: 0.35, pitchRad: 0.25 });
    let opaque = 0;
    for (let i = 3; i < g.diffuseRgba.length; i += 4) if (g.diffuseRgba[i] > 0) opaque++;
    expect(opaque).toBeGreaterThan(2000);
  });

  it('renders clean deterministic DSP horological foley with exact vacuum silence', () => {
    const tick = renderEscapementTripleTick();
    const wind = renderMainspringWindRatchet();
    expect(tick.length).toBe(Math.round(0.14 * 48000));
    expect(wind.length).toBe(Math.round(0.22 * 48000));
    for (const buf of [tick, wind]) {
      let pk = 0;
      for (let i = 0; i < buf.length; i++) pk = Math.max(pk, Math.abs(buf[i]));
      expect(pk).toBeGreaterThan(0.5);
      expect(pk).toBeLessThanOrEqual(0.891);
    }

    const spf = 800;
    const total = TOURBILLON_TIMELINE.durationFrames * spf;
    const v0 = TOURBILLON_TIMELINE.vacuumStartFrame * spf;
    const v1 = (TOURBILLON_TIMELINE.vacuumEndFrame + 1) * spf;
    const train = renderTourbillonEscapementTrain(TOURBILLON_PHASE_EVENTS, total, {
      sr: 48000,
      vacuumRanges: [[v0, v1]],
      windRiserRange: [TOURBILLON_TIMELINE.riserStartFrame * spf, v0],
    });
    expect(train.l.length).toBe(total);
    for (let i = v0; i < v1; i++) {
      expect(train.l[i]).toBe(0);
      expect(train.r[i]).toBe(0);
    }
  });
});
