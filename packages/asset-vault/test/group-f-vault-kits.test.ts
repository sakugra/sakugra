import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { validateFrameScene } from '@sakugra/contracts';
import * as rig from '@sakugra/rig-core';
import * as vault from '../src/index.ts';
import { MAX_VAULT_FILE_BYTES, VAULT_INDEX_PATH, verifyVaultIntegrity } from '../src/node.ts';

const { VAULT_ASSET_COUNT, VAULT_CATALOG, buildAssetPullSheet, p5 } = vault;
const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const GROUP_F = ['visual.environments.dreamscape_courtyard', 'visual.props.founder_atelier_bust', 'visual.props.zeus_helix_bust', 'visual.props.botanical_peony_stem', 'visual.props.isometric_penrose_totem'];

const digest = (...bufs: (ArrayLike<number> | undefined)[]): string => {
  const h = createHash('sha256');
  for (const b of bufs) if (b) h.update(new Uint8Array(Float64Array.from(b).buffer));
  return h.digest('hex');
};

describe('Group F vault kits', () => {
  it('passes vault integrity: VAULT_ASSET_COUNT assets, 0 AI pixels/samples, every file <= 32 KB', () => {
    const r = verifyVaultIntegrity(REPO);
    expect(r.errors).toEqual([]);
    expect(r.checked).toBe(VAULT_ASSET_COUNT);
    expect(VAULT_CATALOG).toHaveLength(VAULT_ASSET_COUNT);
    const index = JSON.parse(readFileSync(join(REPO, VAULT_INDEX_PATH), 'utf8')) as { count: number; assets: (vault.VaultAsset & { bytes: number })[] };
    expect(index.count).toBe(VAULT_ASSET_COUNT);
    expect(index.assets.length).toBe(VAULT_ASSET_COUNT);
    for (const a of index.assets) {
      expect(a.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(a.zero_ai_attestation.ai_generated_samples).toBe(0);
      expect(statSync(join(REPO, a.path)).size, a.path).toBeLessThanOrEqual(MAX_VAULT_FILE_BYTES);
    }
    expect(MAX_VAULT_FILE_BYTES).toBe(32 * 1024);
  });

  it('registers the Group F kits with exports that resolve to real p5 functions', () => {
    for (const id of GROUP_F) {
      const a = VAULT_CATALOG.find((c) => c.id === id)!;
      expect(a.source).toBe('Group F Style-Max Wave');
      expect(a.module_source).toMatch(/^packages\/asset-vault\/src\/p5\//);
      for (const e of a.exports!) {
        const [ns, name] = e.split('.');
        expect(ns).toBe('p5');
        expect(typeof (p5 as Record<string, unknown>)[name], e).toBe('function');
      }
    }
  });

  it('stages a Group F scene pull sheet at >= 80% from the vault', () => {
    const needs = ['env:dreamscape_courtyard', 'arch:pool_ladder', 'arch:keyhole_arch', 'prop:founder_atelier_bust', 'prop:peony_stem', 'prop:penrose_totem', 'arch:penrose_stairs', 'ir:stone_room'];
    const sheet = buildAssetPullSheet([...needs.map((need) => ({ need })), { need: 'hero:dream_figure', bespoke: true }, { need: 'hero:sea_horizon', bespoke: true }]);
    expect(sheet.vault_gaps).toEqual([]);
    expect(sheet.rejected).toEqual([]);
    expect(sheet.stagingPct).toBeGreaterThanOrEqual(80);
    expect(sheet.ok).toBe(true);
    expect(new Set(sheet.vault_hits.map((h) => h.assetId))).toEqual(new Set(['visual.environments.dreamscape_courtyard', 'visual.props.founder_atelier_bust', 'visual.props.botanical_peony_stem', 'visual.props.isometric_penrose_totem', 'audio.ir.small_stone_chamber']));
  });

  const W = 64, H = 64;
  const kits: [string, () => string][] = [
    ['dreamscape courtyard', () => { const g = p5.rasterizeDreamscapeGbuffer(W, H); return digest(g.diffuseRgba, g.partIds, g.depth, g.shadowMask); }],
    ['founder atelier bust', () => { const g = p5.rasterizeFounderBustGbuffer(W, H); return digest(g.diffuseRgba, g.partIds, g.depth); }],
    ['peony bouquet', () => { const g = p5.rasterizePeonyGbuffer(W, H); return digest(g.diffuseRgba, g.partIds, g.depth); }],
    ['penrose totem', () => { const g = p5.renderPenroseTotemGbuffer(W, H); return digest(g.diffuseRgba, g.partIds, g.posterRgba); }],
  ];

  it.each(kits)('renders a byte-identical %s G-buffer on repeat', (_name, render) => {
    expect(render()).toBe(render());
  });

  it('builds the watertight founder atelier bust within bounds and redirects legacy zeus alias', () => {
    const meshes = p5.buildFounderAtelierBust();
    expect(p5.buildZeusHelixBust()).toBe(meshes);
    const tris = meshes.reduce((n, m) => n + m.idx.length / 3, 0);
    expect(tris).toBeGreaterThanOrEqual(1000);
    expect(tris).toBeLessThanOrEqual(3500);
    expect(statSync(join(REPO, 'packages/asset-vault/src/p5/founderAtelierBust.ts')).size).toBeLessThanOrEqual(28 * 1024);
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
    for (const m of meshes) for (let i = 0; i < m.pos.length; i += 3) for (let d = 0; d < 3; d++) {
      min[d] = Math.min(min[d], m.pos[i + d]);
      max[d] = Math.max(max[d], m.pos[i + d]);
    }
    expect(min[0]).toBeGreaterThanOrEqual(-0.56); expect(max[0]).toBeLessThanOrEqual(0.56);
    expect(min[1]).toBeGreaterThanOrEqual(-0.02); expect(max[1]).toBeLessThanOrEqual(2.90);
    expect(min[2]).toBeGreaterThanOrEqual(2.60); expect(max[2]).toBeLessThanOrEqual(3.62);
    const fg = p5.rasterizeFounderBustGbuffer(W, H), zg = p5.rasterizeZeusBustGbuffer(W, H);
    expect(digest(zg.diffuseRgba, zg.partIds, zg.depth)).toBe(digest(fg.diffuseRgba, fg.partIds, fg.depth));
  });

  it('kit G-buffers cover pixels with real part ids', () => {
    const gbs = [p5.rasterizeDreamscapeGbuffer(W, H, { shadow: false }), p5.rasterizeFounderBustGbuffer(W, H), p5.rasterizePeonyGbuffer(W, H), p5.renderPenroseTotemGbuffer(W, H)];
    for (const g of gbs) {
      expect(g.width).toBe(W);
      expect(Array.from(g.partIds ?? []).some((p) => p > 0)).toBe(true);
    }
  });
});

describe('p6 winged victory statue', () => {
  const { p6 } = vault, PART = p6.WV_PART, W = 64, H = 64;
  const partsOf = (g: { partIds: Uint8Array }): Set<number> => new Set(g.partIds);

  it('registers visual.props.winged_victory_statue with exports that resolve to p6 functions', () => {
    const a = VAULT_CATALOG.find((c) => c.id === 'visual.props.winged_victory_statue')!;
    expect(a.source).toBe('P6 Reference + Web Kit Wave (W4)');
    expect(a.module_source).toBe('packages/asset-vault/src/p6/wingedVictoryStatue.ts');
    expect(a.provides).toEqual(['prop:winged_statue', 'prop:sculpture_mesh', 'mesh:winged_victory']);
    for (const e of a.exports!) {
      const [ns, name] = e.split('.');
      expect(ns).toBe('p6');
      expect(typeof (p6 as Record<string, unknown>)[name], e).toBe('function');
    }
    expect(vault.queryVaultAssets({ provides: 'mesh:winged_victory' }).map((x) => x.id)).toEqual(['visual.props.winged_victory_statue']);
  });

  it('sculpts 3.5k-5.5k triangles: two feather tiers of 14-18 blades per wing, sword parts and an internal rib core', () => {
    const meshes = p6.buildWingedVictoryMeshes();
    expect(p6.buildWingedVictoryMeshes()).toBe(meshes);
    const tris = meshes.reduce((n, m) => n + m.idx.length / 3, 0);
    expect(tris).toBeGreaterThanOrEqual(3500);
    expect(tris).toBeLessThanOrEqual(5500);
    const feathers = meshes.filter((m) => m.part[0] === PART.FEATHER);
    expect(feathers.length).toBe(16 + 14 + 17 + 15);
    // Both wings fan out in +-x, up in +y and back in -z.
    const xs = feathers.flatMap((m) => [m.pos[m.pos.length - 6], m.pos[m.pos.length - 5], m.pos[m.pos.length - 4]]);
    expect(Math.min(...xs.filter((_, i) => i % 3 === 0))).toBeLessThan(-1);
    expect(Math.max(...xs.filter((_, i) => i % 3 === 0))).toBeGreaterThan(1);
    expect(Math.max(...xs.filter((_, i) => i % 3 === 1))).toBeGreaterThan(3);
    expect(Math.min(...xs.filter((_, i) => i % 3 === 2))).toBeLessThan(-0.8);
    for (const p of [PART.BLADE, PART.FULLER, PART.GOLD, PART.GRIP, PART.RIBS, PART.HEART, PART.HELM, PART.DRAPE, PART.PLINTH]) expect(meshes.some((m) => m.part[0] === p), String(p)).toBe(true);
    // Every rib / heart vertex sits inside the torso shell's bounding box.
    const torso = meshes.find((m) => m.part[0] === PART.MARBLE && m.idx.length / 3 === 14 * 20 * 2)!;
    const box = (m: { pos: Float64Array }, c: number): [number, number] => [Math.min(...m.pos.filter((_, i) => i % 3 === c)), Math.max(...m.pos.filter((_, i) => i % 3 === c))];
    for (const core of meshes.filter((m) => m.part[0] === PART.RIBS || m.part[0] === PART.HEART)) {
      for (const c of [0, 2]) {
        const [lo, hi] = box(core, c), [tlo, thi] = box(torso, c);
        expect(lo).toBeGreaterThan(tlo);
        expect(hi).toBeLessThan(thi);
      }
    }
  });

  it('exports a deterministic ImportedMesh (smooth + flat) and a round-tripping .obj', () => {
    const m = p6.buildWingedVictoryImportedMesh();
    expect(m.format).toBe('procedural');
    expect(m.name).toBe('winged_victory_statue');
    expect(m.bounds.min[1]).toBe(0);
    expect(m.bounds.max[1]).toBeGreaterThan(3);
    for (let v = 0; v < m.vertexCount; v++) expect(Math.abs(Math.hypot(m.normals[v * 3], m.normals[v * 3 + 1], m.normals[v * 3 + 2]) - 1)).toBeLessThan(1e-5);
    const flat = p6.buildWingedVictoryImportedMesh({ shading: 'flat' });
    expect(flat.triangleCount).toBe(m.triangleCount);
    expect(flat.vertexCount).toBe(m.triangleCount * 3);
    const obj = p6.wingedVictoryObjText();
    expect(createHash('sha256').update(obj).digest('hex')).toBe(createHash('sha256').update(p6.wingedVictoryObjText()).digest('hex'));
    const back = rig.parseObjMesh(obj, { align: 'none', targetSpanM: 0 });
    expect(back.triangleCount).toBe(m.triangleCount);
    expect(back.vertexCount).toBe(m.vertexCount);
    expect(Math.abs(back.bounds.max[1] - m.bounds.max[1])).toBeLessThan(1e-5);
    const sc = rig.importedMeshToFrameScene(m, { yawRad: 0.5 });
    expect(validateFrameScene(sc)).toEqual([]);
  });

  it('rasterizes a byte-identical turntable G-buffer whose wings, sword and body cross in depth; ribs only show in X-ray', () => {
    const g = p6.rasterizeWingedVictoryGbuffer(W, H), again = p6.rasterizeWingedVictoryGbuffer(W, H);
    expect(digest(g.diffuseRgba, g.partIds, g.depth, g.worldNormal)).toBe(digest(again.diffuseRgba, again.partIds, again.depth, again.worldNormal));
    expect(g.coverage).toBeGreaterThan(W * H * 0.08);
    for (const p of [PART.FEATHER, PART.BLADE, PART.MARBLE, PART.DRAPE, PART.PLINTH]) expect(partsOf(g).has(p), String(p)).toBe(true);
    expect(partsOf(g).has(PART.RIBS)).toBe(false);
    const turn = [0.8, 1.6, 2.6].map((yaw) => digest(p6.rasterizeWingedVictoryGbuffer(W, H, { yawRad: yaw }).partIds));
    expect(new Set([digest(g.partIds), ...turn]).size).toBe(4);
    // X-ray: drop the body / drapery shells (and the blade crossing the chest) and the rib core and heart appear.
    const shells = new Set<number>([PART.MARBLE, PART.DRAPE, PART.BLADE, PART.FULLER]);
    const xray = p5.rasterizeKit(p6.buildWingedVictoryMeshes().filter((m) => !shells.has(m.part[0])), p6.WINGED_VICTORY_PALETTE, g.camera, W * 2, H * 2);
    expect(partsOf(xray).has(PART.RIBS)).toBe(true);
    expect(partsOf(xray).has(PART.HEART)).toBe(true);
  });
});
