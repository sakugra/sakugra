import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as vault from '../src/index.ts';
import { verifyVaultIntegrity } from '../src/node.ts';

const { p6, VAULT_CATALOG, VAULT_ASSET_COUNT } = vault;
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const W = 160, H = 120;
const FRAMES = [10, 220, 480, 760];
const NEW_IDS = [
  'visual.props.mechanical_primitives', 'visual.props.cordless_drill_cutaway',
  'audio.foley.dc_motor_whine', 'audio.foley.clutch_ratchet_click', 'audio.foley.chuck_jaw_ratchet',
];

const hash = (g: vault.p5.KitGbuffer): string => createHash('sha256').update(g.diffuseRgba).update(g.partIds).digest('hex');

describe('Wave 2A cordless drill assembly', () => {
  it('builds internals covering every subsystem part and a peelable shell', () => {
    const s = p6.evalDrillKinematics(220);
    const parts = new Set<number>();
    for (const m of p6.buildCordlessDrillInternalMeshes(s)) for (const p of m.part) parts.add(p);
    for (const id of [p6.DRILL_PART.STATOR_MAGNET, p6.DRILL_PART.COPPER_COIL, p6.DRILL_PART.SUN_GEAR, p6.DRILL_PART.PLANET_GEAR, p6.DRILL_PART.RING_GEAR, p6.DRILL_PART.CLUTCH_SPRING, p6.DRILL_PART.CHUCK_JAW, p6.DRILL_PART.BATTERY_CELL]) expect(parts.has(id)).toBe(true);
    const shell = p6.buildCordlessDrillShellMeshes(s);
    expect(shell).toHaveLength(3);
    expect(shell[0].idx.length).toBeGreaterThan(0);
  });

  it('rasterizes internals, shell and both layers with real coverage and negative space', () => {
    const s = p6.evalDrillKinematics(220);
    const cov = (layer: 'internals' | 'shell' | 'both'): number => p6.rasterizeCordlessDrillGbuffer(W, H, s, { layer }).coverage;
    expect(cov('internals')).toBeGreaterThan(W * H * 0.03);
    expect(cov('shell')).toBeGreaterThan(W * H * 0.03);
    expect(cov('both')).toBeGreaterThanOrEqual(Math.max(cov('internals'), cov('shell')));
    expect(cov('both')).toBeLessThan(W * H * 0.78);
  });

  it('is deterministic and visibly moves between frames 10, 220, 480 and 760', () => {
    const shots = FRAMES.map((f) => hash(p6.rasterizeCordlessDrillGbuffer(W, H, p6.evalDrillKinematics(f), { layer: 'internals' })));
    expect(new Set(shots).size).toBe(FRAMES.length);
    expect(hash(p6.rasterizeCordlessDrillGbuffer(W, H, p6.evalDrillKinematics(220), { layer: 'internals' }))).toBe(shots[1]);
  });

  it('dims inactive subsystems and lifts the active one', () => {
    const tones = (sub: vault.p6.DrillSubsystem): number => {
      const s = { ...p6.evalDrillKinematics(220), activeSubsystem: sub };
      const m = p6.buildCordlessDrillInternalMeshes(s)[0];
      return m.tone[0];
    };
    expect(tones('motor')).toBeGreaterThan(tones('all'));
    expect(tones('chuck')).toBeLessThan(tones('all'));
  });

  it('registers 5 new zero-AI vault assets and passes integrity at VAULT_ASSET_COUNT', () => {
    expect(VAULT_CATALOG).toHaveLength(VAULT_ASSET_COUNT);
    for (const id of NEW_IDS) {
      const a = VAULT_CATALOG.find((c) => c.id === id);
      expect(a, id).toBeDefined();
      expect(a!.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(a!.zero_ai_attestation.ai_generated_samples).toBe(0);
    }
    const r = verifyVaultIntegrity(REPO);
    expect(r.errors).toEqual([]);
    expect(r.checked).toBe(VAULT_ASSET_COUNT);
  });
});
