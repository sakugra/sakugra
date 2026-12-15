import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import * as vault from '../src/index.ts';
import { getPropSonicBody } from '../src/music/propResonators.ts';
import { verifyVaultIntegrity } from '../src/node.ts';

const { p6, VAULT_CATALOG, VAULT_ASSET_COUNT } = vault;
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const W = 160, H = 160;
const FRAMES = [20, 300, 750, 960];
const NEW_IDS = [
  'visual.vfx.mechanism_beat_kit', 'visual.vfx.engineering_hud_kit', 'visual.props.bicycle_freehub_cutaway', 'audio.foley.freehub_pawl_snap',
];

const hash = (g: vault.p5.KitGbuffer): string => createHash('sha256').update(g.diffuseRgba).update(g.partIds).digest('hex');
const partsOf = (meshes: readonly { part: Uint8Array }[]): Set<number> => new Set(meshes.flatMap((m) => [...m.part]));

describe('Wave 2A bicycle freehub assembly', () => {
  it('builds every internal part and a peelable shell', () => {
    const P = p6.FREEHUB_PART, s = p6.evalFreehubKinematics(300);
    const parts = partsOf(p6.buildFreehubInternalMeshes(s));
    for (const id of [P.RATCHET_RING, P.DRIVER_BODY, P.PAWL_STEEL, P.PAWL_SPRING, P.BEARING_BALL, P.THRU_AXLE, P.LOCK_RING, P.CASSETTE_SPROCKET]) expect(parts.has(id), `part ${id}`).toBe(true);
    const shell = partsOf(p6.buildFreehubShellMeshes(s));
    expect(shell.has(P.HUB_SHELL) && shell.has(P.SPOKE_FLANGE)).toBe(true);
    const closed = p6.buildFreehubShellMeshes({ ...s, housingPeel01: 0 }), open = p6.buildFreehubShellMeshes({ ...s, housingPeel01: 1 });
    const zMax = (ms: typeof closed): number => Math.max(...ms.slice(2).flatMap((m) => [...m.pos].filter((_, i) => i % 3 === 2)));
    expect(zMax(open)).toBeGreaterThan(zMax(closed) + 0.3);
  });

  it('rotateAboutZ rotates, translates and never shares or compounds tone buffers', () => {
    const m = p6.buildFreehubInternalMeshes(p6.evalFreehubKinematics(300))[0];
    const r = p6.rotateAboutZ(m, Math.PI / 2, 1, 2, 3);
    expect(r.tone).not.toBe(m.tone);
    expect(r.pos[0]).toBeCloseTo(-m.pos[1] + 1, 9);
    expect(r.pos[1]).toBeCloseTo(m.pos[0] + 2, 9);
    expect(r.pos[2]).toBeCloseTo(m.pos[2] + 3, 9);
    const before = m.tone[0];
    r.tone[0] = 0;
    expect(m.tone[0]).toBe(before);
  });

  it('rasterizes internals, shell and both with real coverage and negative space', () => {
    const s = { ...p6.evalFreehubKinematics(300), housingPeel01: 0.6 };
    const cov = (layer: 'internals' | 'shell' | 'both'): number => p6.rasterizeFreehubGbuffer(W, H, s, { layer }).coverage;
    expect(cov('internals')).toBeGreaterThan(W * H * 0.12);
    expect(cov('shell')).toBeGreaterThan(W * H * 0.05);
    expect(cov('both')).toBeGreaterThanOrEqual(Math.max(cov('internals'), cov('shell')));
    expect(cov('both')).toBeLessThan(W * H * 0.9);
    const g = p6.rasterizeFreehubGbuffer(W, H, s, { layer: 'internals' });
    const seen = new Set(g.partIds);
    for (const id of [p6.FREEHUB_PART.RATCHET_RING, p6.FREEHUB_PART.PAWL_STEEL, p6.FREEHUB_PART.DRIVER_BODY]) expect(seen.has(id), `visible part ${id}`).toBe(true);
    const tilted = p6.rasterizeFreehubGbuffer(W, H, s, { layer: 'internals', yawRad: 0.7, pitchRad: 0.35 });
    expect(new Set(tilted.partIds).has(p6.FREEHUB_PART.CASSETTE_SPROCKET)).toBe(true);
  });

  it('is deterministic and visibly moves between frames 20, 300, 750 and 960', () => {
    const shots = FRAMES.map((f) => hash(p6.rasterizeFreehubGbuffer(W, H, p6.evalFreehubKinematics(f), { layer: 'internals' })));
    expect(new Set(shots).size).toBe(FRAMES.length);
    expect(hash(p6.rasterizeFreehubGbuffer(W, H, p6.evalFreehubKinematics(300), { layer: 'internals' }))).toBe(shots[1]);
  });

  it('spotlights the active zone and raises pawl emission with spark and torque', () => {
    const base = p6.evalFreehubKinematics(300);
    const tone = (zone: vault.p6.FreehubKinematicsState['activeZone']): number => p6.buildFreehubInternalMeshes({ ...base, activeZone: zone })[0].tone[0];
    expect(tone('ratchet')).toBeGreaterThan(tone('all'));
    expect(tone('cassette')).toBeLessThan(tone('all'));
    expect(tone('all')).toBe(p6.buildFreehubInternalMeshes({ ...base, activeZone: 'all' })[0].tone[0]);
    const emit = (spark: number, load: number): number => {
      const m = p6.buildFreehubInternalMeshes({ ...base, activeZone: 'all', sparkIntensity01: spark, torqueLoad01: load }).find((x) => x.part[0] === p6.FREEHUB_PART.PAWL_STEEL)!;
      return m.emit[0];
    };
    expect(emit(1, 1)).toBeGreaterThan(emit(0, 0));
  });

  it('registers 4 new zero-AI vault assets, a grounded SonicBody and passes integrity at VAULT_ASSET_COUNT', () => {
    expect(VAULT_CATALOG).toHaveLength(VAULT_ASSET_COUNT);
    for (const id of NEW_IDS) {
      const a = VAULT_CATALOG.find((c) => c.id === id);
      expect(a, id).toBeDefined();
      expect(a!.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(a!.zero_ai_attestation.ai_generated_samples).toBe(0);
    }
    const body = getPropSonicBody('visual.props.bicycle_freehub_cutaway');
    expect(body?.material).toBe('iron');
    expect(body?.exciterVaultId).toBe('audio.foley.freehub_pawl_snap');
    const r = verifyVaultIntegrity(REPO);
    expect(r.errors).toEqual([]);
    expect(r.checked).toBe(VAULT_ASSET_COUNT);
  });
});
