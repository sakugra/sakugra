import { cpSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { STYLE_CARTRIDGES, auditStyleCartridgeRegistryTokens, qFromAxisAngle, type Quat } from '@sakugra/contracts';
import * as rigCore from '@sakugra/rig-core';
import { applyStyleCartridgeToGbuffer, type CartridgeGbuffer } from '@sakugra/pixel-renderer';
import { truePeakLimit } from '@sakugra/sfx-foley/browser';
import { VAULT_CATALOG, VAULT_TAXONOMY, buildAssetPullSheet, p1, p2, p3, p4, queryVaultAssets, renderStoneChamberIr, renderSubDrop, type VaultAsset } from '../src/index.ts';
import { buildVaultFiles, renderFramePool, verifyVaultIntegrity, VAULT_INDEX_PATH } from '../src/node.ts';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const SRC = join(REPO, 'packages', 'asset-vault', 'src');
const tmps: string[] = [];
afterAll(() => tmps.forEach((d) => rmSync(d, { recursive: true, force: true })));

const walk = (dir: string): string[] => readdirSync(dir).flatMap((f) => (statSync(join(dir, f)).isDirectory() ? walk(join(dir, f)) : [join(dir, f)]));
const finite = (a: ArrayLike<number>): boolean => Array.from(a).every(Number.isFinite);

// Union of contracts' registry ban list and studio-app's THIRD_PARTY_TRADEMARKS, folded the contracts way.
const TRADEMARK_TOKENS = ['OBRA', 'TRINITRON', 'PS1', 'PSX', 'PLAYSTATION', 'SONY', 'SPIDER', 'NINTENDO', 'WINAMP', 'MINIDISC', 'AKIRA', 'GHIBLI', 'PIXAR'];
function trademarkHits(text: string): string[] {
  const up = text.toUpperCase();
  const words = ` ${up.replace(/[^A-Z0-9]+/g, ' ')} `;
  const joined = up.replace(/[^A-Z0-9]+/g, '');
  return TRADEMARK_TOKENS.filter((t) => words.includes(` ${t} `) || (t.length >= 5 && joined.includes(t)));
}

describe('P2 shadow shinobi', () => {
  const { preset } = p2.shinobiRig();

  it('welds the rig with katana / scabbard / kunai sockets', () => {
    expect(preset.skeleton.bones.length).toBeGreaterThan(10);
    for (const s of Object.values(p2.SOCKET)) expect(() => p2.socketOf(preset, s)).not.toThrow();
  });

  it('builds katana, hip scabbard and kunai WeaponSpecs plus a 3-kunai fan', () => {
    const a = p2.shinobiArsenal(preset);
    for (const w of [a.katana, a.katanaSheathed, a.sheath, a.kunai]) expect(w).toBeTruthy();
    expect(a.projectiles).toHaveLength(p2.KUNAI_COUNT);
  });

  it('builds 9/10-rung diagonal scarf ladders and obi tails', () => {
    const pins = p2.pinTable(p2.shinobiWardrobe(preset, 1, p2.STATE_TABLE.idle_breath.wind));
    const scarves = pins.filter((p) => p.id.includes('scarf'));
    expect(scarves.map((s) => s.rungs).sort()).toEqual([10, 9].sort());
    expect(pins.some((p) => p.id.includes('obi'))).toBe(true);
    for (const s of scarves) expect(Math.abs(s.pins[0][1] - s.pins[1][1])).toBeGreaterThan(1e-4); // diagonal, not level
  });

  it('evaluates all 9 combat/movement state clips', () => {
    const evals = p2.evalAllStates(preset);
    expect(evals.map((e) => e.id)).toEqual([...p2.STATE_IDS]);
    for (const e of evals) {
      expect(e.key_ms.length).toBeGreaterThan(0);
      expect(e.clip).toBeTruthy();
    }
  });

  it('re-exports the engine seam auditor and true-peak limiter', () => {
    expect(typeof p2.auditSpriteSheetSeamAndClip).toBe('function');
    expect(p2.truePeakLimit).toBe(truePeakLimit);
    const l = new Float32Array(4800).map((_, i) => (i % 2 ? 1.4 : -1.4));
    const out = p2.truePeakLimit(l, l.slice());
    expect(p2.measureTruePeakDbTp(out.left, out.right)).toBeLessThanOrEqual(-1.0);
  });
});

describe('P3 keystone kit + Godot ports', () => {
  it('builds the arch with the keystone left out, plinth and two lathe columns', () => {
    const arch = p3.buildArchitecture();
    const names = arch.map((m) => m.name);
    expect(names.filter((n) => n.startsWith('voussoir_'))).toHaveLength(8);
    expect(names).not.toContain(`voussoir_${p3.ARCH.keystoneIndex}`);
    expect(names.filter((n) => n.startsWith('column_'))).toHaveLength(2);
    expect(names).toContain('plinth');
    for (const m of arch) expect(finite(m.positions)).toBe(true);
    expect(p3.buildKeystone(p3.ARCH_APEX, [0, 0, 0, 1], 1).positions.length).toBe(24);
    expect(p3.buildFloor().uvs?.length).toBe(15 * 15 * 2);
  });

  it('shatters the keystone only after the trigger', () => {
    const spec = { origin: p3.ARCH_APEX, triggerSimTime: 1, shardCount: 18, impulse: 3, seed: 7 };
    expect(p3.buildKeystoneShards(spec, 0.5, 0.1)).toEqual([]);
    const shards = p3.buildKeystoneShards(spec, 1.5, 0.1);
    expect(shards.reduce((n, m) => n + m.positions.length / 18, 0)).toBe(18); // 6 verts per octahedral shard
  });

  it('ports all 7 cartridges into the Godot post shader, trademark-clean', () => {
    expect(p3.GODOT_CARTRIDGE_PORTS.map((p) => p.code)).toEqual(['D20', 'C12', 'D17', 'C15', 'C14', 'D16', 'E21']);
    const src = p3.CARTRIDGE_POST_SHADER;
    for (const port of p3.GODOT_CARTRIDGE_PORTS) {
      const spec = STYLE_CARTRIDGES.find((c) => c.id === port.cartridgeId);
      expect(spec?.shortCode.startsWith(port.code)).toBe(true);
      expect(src).toContain(`vec3 ${port.glsl}(vec2 p)`);
      expect(src).toContain(`col = ${port.glsl}(p);`);
      if (port.uniform < 6) expect(src).toContain(`cartridge == ${port.uniform})`);
      expect(auditStyleCartridgeRegistryTokens([spec!])).toEqual([]);
    }
    for (const [file, text] of Object.entries(p3.GODOT_SHADER_FILES)) {
      expect(trademarkHits(text), file).toEqual([]);
      expect(text.startsWith('shader_type ')).toBe(true);
      expect(readFileSync(join(REPO, 'vault/visual/vfx/godot', file), 'utf8')).toBe(text);
    }
  });

  it('re-exports the rig-core hero hand actor, retargeter and skinning', () => {
    expect(p3.HeroHandActor).toBe(rigCore.HeroHandActor);
    expect(p3.retargetHand).toBe(rigCore.retargetHand);
    const mesh = p3.getWatertightHandMeshData();
    const rest = p3.poseHandMesh(mesh, Array.from({ length: 16 }, (): Quat => [0, 0, 0, 1]));
    expect(rest.length).toBe(mesh.positions.length);
    expect(finite(rest)).toBe(true);
  });
});

describe('P1 reel kit', () => {
  it('builds the mirror bust with an 852-triangle mask, shards it on impact, and stands it on a plinth', () => {
    const intact = p1.bustMeshes(0, false);
    expect(intact).toHaveLength(5);
    expect(intact[0].idx.length / 3).toBe(852);
    const broken = p1.bustMeshes(1, true);
    expect(broken).toHaveLength(6); // + detection marker
    expect(broken[0].pos).not.toEqual(intact[0].pos);
    for (const m of broken) expect(finite(m.pos)).toBe(true);
    expect(broken[3].part.every((p) => p === p1.P.ACCENT)).toBe(true);
  });

  it('builds the arched mirror pedestal (frame + glass)', () => {
    const [frame, glass] = p1.mirrorArchMeshes();
    expect(frame.part[0]).toBe(p1.P.FRAME);
    expect(glass.part[0]).toBe(p1.P.MIRROR);
  });

  it('Voronoi-shards triangles deterministically', () => {
    const pos = [0, 0, 0, 1, 0, 0, 0, 1, 0, -0.5, -1, 0, 0.5, -1, 0, 0, -1.2, 0];
    const a = p1.voronoiTriangleShards(pos, [0, 1, 2, 3, 4, 5], 8, 852);
    expect(a.shardOf.every((s) => s < 8)).toBe(true);
    expect(p1.voronoiTriangleShards(pos, [0, 1, 2, 3, 4, 5], 8, 852).shardOf).toEqual(a.shardOf);
  });

  it('cracks screen-space Voronoi glass outward from the origin', () => {
    const g = p1.voronoiGlassFracture({ origin: { x: 100, y: 100 }, cellPx: 24, reachPx: 140 });
    expect(g.mask(100, 100, 0)).toBe(0);
    expect(g.mask(100, 100, 1)).toBe(1);
    expect(g.shard(10, 10)).toBe(g.shard(10, 10));
    let near = 0, far = 0;
    for (let y = 0; y < 200; y += 4) for (let x = 0; x < 200; x += 4) {
      const c = g.crack(x, y, 0.3);
      expect(c).toBeGreaterThanOrEqual(0);
      expect(c).toBeLessThanOrEqual(1);
      const d = Math.hypot(x - 100, y - 100);
      if (d < 30) near += g.mask(x, y, 0.3);
      if (d > 100) far += g.mask(x, y, 0.3);
    }
    expect(near).toBeGreaterThan(0);
    expect(far).toBe(0);
  });

  const goertzel = (x: Float32Array, f: number, sr: number): number => {
    const k = 2 * Math.cos((2 * Math.PI * f) / sr);
    let s1 = 0, s2 = 0;
    for (const v of x) [s1, s2] = [v + k * s1 - s2, s1];
    return s1 * s1 + s2 * s2 - k * s1 * s2;
  };

  it('plays phase-accumulated voices at the right pitch, deterministically', () => {
    const bus = p1.stereoBus(1);
    p1.feltPiano(bus, 0, 69, 0.5);
    expect(goertzel(bus.l, 440, bus.sr)).toBeGreaterThan(20 * goertzel(bus.l, 415, bus.sr));
    const again = p1.stereoBus(1);
    p1.feltPiano(again, 0, 69, 0.5);
    expect(again.l).toEqual(bus.l);

    const bell = p1.stereoBus(1);
    p1.glassBell(bell, 0, 81, 0.3, 0.4);
    expect(goertzel(bell.l, 880 * 2.76, bell.sr)).toBeGreaterThan(goertzel(bell.l, 880 * 2, bell.sr));

    const hb = p1.stereoBus(0.6);
    p1.heartbeat(hb, 0, 0.8);
    expect(goertzel(hb.l, 45, hb.sr)).toBeGreaterThan(50 * goertzel(hb.l, 1000, hb.sr));
    for (const b of [bus, bell, hb]) expect(finite(b.l) && finite(b.r)).toBe(true);
  });

  it('has zero sin(TAU * f * t) oscillators in the promoted audio code', () => {
    for (const f of ['p1/voices.ts', 'audio.ts']) {
      const code = readFileSync(join(SRC, f), 'utf8');
      expect(code.match(/sin\(\s*TAU\s*\*/g), f).toBeNull();
    }
  });
});

describe('P4 sanctuary kit', () => {
  it('builds the stepped plinth island, armillary rings and 96 pre-fractured obelisk shards', () => {
    const island = p4.newMesh();
    p4.buildStatic(island, 7);
    expect(island.idx.length).toBeGreaterThan(0);
    const rings = p4.newMesh();
    p4.buildRings(rings, [0, 0.5, 1], [0, 0, 0], 0);
    expect(rings.part.every((p) => p === p4.PART.ring || p === p4.PART.accent)).toBe(true);
    const shards = p4.buildShards(11);
    expect(shards).toHaveLength(p4.PROP_XZ.length * p4.SHARDS_PER_PROP);
    expect(shards.filter((s) => s.tip)).toHaveLength(p4.PROP_XZ.length * 4);
    expect(p4.groundAt(0, 0)).toBeGreaterThan(p4.groundAt(3, 0));
    expect(p4.groundAt(9, 9)).toBe(-Infinity);
    const m = p4.newMesh();
    p4.shardInto(m, shards[0], shards[0].rest, qFromAxisAngle([0, 1, 0], 0.3), 200);
    expect(m.idx.length).toBe(36);
  });

  it('stamps a deterministic 5-stroke vermilion seal in two cuts', () => {
    const W = 96, H = 96;
    const stamp = (variant: number): Uint8Array => {
      const rgba = new Uint8Array(W * H * 4).fill(240);
      p4.stampSeal(rgba, W, H, 48, 48, 36, 0.1, variant, 5);
      return rgba;
    };
    const a = stamp(0);
    expect(stamp(0)).toEqual(a);
    expect(stamp(1)).not.toEqual(a);
    let red = 0;
    for (let i = 0; i < a.length; i += 4) if (a[i] > a[i + 1] + 80) red++;
    expect(red).toBeGreaterThan(50);
  });

  it('governs the live texel scale and presses byte-identically with a reused field', () => {
    const g = new p4.AdaptiveTexelGovernor({ budgetMs: 13, minScale: 2, maxScale: 4 });
    for (let i = 0; i < 40; i++) g.observe(30);
    expect(g.scale).toBe(4);
    for (let i = 0; i < 40; i++) g.observe(1);
    expect(g.scale).toBe(2);

    const press = p4.createFieldReusingPress();
    for (const r of [10, 13]) {
      const w = 32, h = 32, rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (Math.hypot(x - 16, y - 16) < r) rgba.set([200, 120 + r, 90, 255], (y * w + x) * 4);
      const gbuf: CartridgeGbuffer = { width: w, height: h, diffuseRgba: rgba };
      expect(press('cad_cutaway', gbuf).rgba).toEqual(applyStyleCartridgeToGbuffer('cad_cutaway', gbuf).rgba);
    }
  });
});

describe('vault governance', () => {
  it('covers the full taxonomy with unique ids that live under vault/<domain>/<category>/', () => {
    expect(new Set(VAULT_CATALOG.map((a) => a.id)).size).toBe(VAULT_CATALOG.length);
    for (const a of VAULT_CATALOG) {
      expect(VAULT_TAXONOMY[a.domain]).toContain(a.category);
      expect(a.path.startsWith(`vault/${a.domain}/${a.category}/`)).toBe(true);
    }
    for (const [d, cats] of Object.entries(VAULT_TAXONOMY)) for (const c of cats) expect(statSync(join(REPO, 'vault', d, c)).isDirectory()).toBe(true);
  });

  it('queries by capability, prefix, domain and text', () => {
    expect(queryVaultAssets({ provides: 'weapon:katana' }).map((a) => a.id)).toEqual(['visual.props.shinobi_weapons']);
    expect(queryVaultAssets({ provides: 'clip:' })).toHaveLength(1);
    expect(queryVaultAssets({ provides: 'shader:D17' })[0].path).toBe('vault/visual/vfx/godot/cartridge_post.gdshader');
    expect(queryVaultAssets({ domain: 'music', category: 'patches' })).toHaveLength(16);
    expect(queryVaultAssets({ domain: 'music', category: 'kits' })).toHaveLength(1);
    expect(queryVaultAssets({ provides: 'music:velvet_cloud' })).toHaveLength(6);
    expect(queryVaultAssets({ domain: 'music', category: 'wavetables' })).toHaveLength(5);
    expect(queryVaultAssets({ provides: 'music:srave' }).map((a) => a.id)).toEqual(['music.patches.rave_supersaw', 'music.patches.rave_wt_lead', 'music.patches.rave_arp_pluck']);
    expect(queryVaultAssets({ text: 'obelisk' }).length).toBeGreaterThan(0);
  });

  it('passes a pull sheet at >= 80% vault staging and fails below it', () => {
    const hits = ['weapon:katana', 'clip:run_dash', 'arch:keystone_arch', 'shader:D17', 'instrument:felt_piano', 'ir:stone_room', 'prop:armillary_sphere', 'cloth:scarf'].map((need) => ({ need }));
    const ok = buildAssetPullSheet([...hits, { need: 'hero:bespoke_sigil', bespoke: true }, { need: 'hero:bespoke_banner', bespoke: true }]);
    expect(ok.stagingPct).toBe(80);
    expect(ok.ok).toBe(true);
    const low = buildAssetPullSheet([...hits.slice(0, 7), ...['a', 'b', 'c'].map((n) => ({ need: `hero:${n}`, bespoke: true }))]);
    expect(low.stagingPct).toBe(70);
    expect(low.ok).toBe(false);
  });

  it('reports gaps and rejects impersonation hacks (watch tick pitched into a footstep)', () => {
    const gap = buildAssetPullSheet([{ need: 'foley:footstep_wood' }]);
    expect(gap.vault_gaps).toEqual(['foley:footstep_wood']);
    expect(gap.ok).toBe(false);

    const tick: VaultAsset = { ...VAULT_CATALOG[0], id: 'audio.foley.watch_tick', domain: 'audio', category: 'foley', path: 'vault/audio/foley/tick.wav', provides: ['foley:watch_tick'] };
    const hack = buildAssetPullSheet([{ need: 'foley:footstep', substitute: { assetId: tick.id, pitchCents: -1200 } }], [...VAULT_CATALOG, tick]);
    expect(hack.rejected[0].reason).toMatch(/impersonation/);
    expect(hack.ok).toBe(false);
    expect(buildAssetPullSheet([{ need: 'foley:footstep', substitute: { assetId: 'music.patches.heartbeat' } }]).rejected).toHaveLength(1);

    expect(buildAssetPullSheet([{ need: 'foley:watch_tick', substitute: { assetId: tick.id, pitchCents: 400 } }], [tick]).rejected[0].reason).toMatch(/300/);
    expect(buildAssetPullSheet([{ need: 'foley:watch_tick', substitute: { assetId: tick.id, pitchCents: -200 } }], [tick]).ok).toBe(true);
  });
});

describe('vault integrity', () => {
  it('verifies every index.json entry against disk SHA-256 with zero AI pixels and samples', () => {
    const r = verifyVaultIntegrity(REPO);
    expect(r.errors).toEqual([]);
    expect(r.checked).toBe(VAULT_CATALOG.length);
    const index = JSON.parse(readFileSync(join(REPO, VAULT_INDEX_PATH), 'utf8')) as { assets: (VaultAsset & { bytes: number })[] };
    for (const a of index.assets) {
      expect(a.zero_ai_attestation.ai_generated_pixels).toBe(0);
      expect(a.zero_ai_attestation.ai_generated_samples).toBe(0);
      expect(a.bytes).toBeLessThan(80 * 1024);
    }
  });

  it('regenerates byte-identical vault files (committed vault is current and deterministic)', () => {
    for (const [rel, bytes] of buildVaultFiles(REPO)) expect(new Uint8Array(readFileSync(join(REPO, rel))), rel).toEqual(bytes);
  });

  it('keeps every vault text file and package source trademark-clean', () => {
    const files = [...walk(join(REPO, 'vault')), ...walk(SRC)].filter((f) => /\.(json|md|gdshader|ts)$/.test(f));
    for (const f of files) expect(trademarkHits(readFileSync(f, 'utf8')), f).toEqual([]);
  });

  it('fails on tampered bytes, a false attestation, or an unvetted module edit', () => {
    const root = mkdtempSync(join(tmpdir(), 'vault-'));
    tmps.push(root);
    cpSync(SRC, join(root, 'packages/asset-vault/src'), { recursive: true });
    // Promoted patches (warm_bass, unison_pulse) pin modules outside asset-vault.
    for (const a of VAULT_CATALOG) if (a.module_source && !a.module_source.startsWith('packages/asset-vault/')) cpSync(join(REPO, a.module_source), join(root, a.module_source));
    for (const [rel, bytes] of buildVaultFiles(REPO)) {
      mkdirSync(dirname(join(root, rel)), { recursive: true });
      writeFileSync(join(root, rel), bytes);
    }
    expect(verifyVaultIntegrity(root).ok).toBe(true);

    const wav = join(root, 'vault/audio/ir/small_stone_chamber_stereo_48k16.wav');
    const b = readFileSync(wav);
    b[1000] ^= 1;
    writeFileSync(wav, b);
    const idxPath = join(root, VAULT_INDEX_PATH);
    const idx = JSON.parse(readFileSync(idxPath, 'utf8'));
    idx.assets[0].zero_ai_attestation.ai_generated_pixels = 12;
    writeFileSync(idxPath, JSON.stringify(idx));
    writeFileSync(join(root, 'packages/asset-vault/src/p2/rig.ts'), '// edited\n', { flag: 'a' });

    const errors = verifyVaultIntegrity(root).errors.join('\n');
    expect(errors).toMatch(/audio\.ir\.small_stone_chamber: SHA-256 mismatch/);
    expect(errors).toMatch(/ai_generated_pixels: 0/);
    expect(errors).toMatch(/visual\.rigs\.shadow_shinobi: module .*rig\.ts changed/);
  });

  it('seeds a strictly mono sub drop and a decorrelated stereo IR whose highs die first', () => {
    const sub = renderSubDrop();
    expect(sub.length).toBe(16320);
    expect(Math.max(...sub.map(Math.abs))).toBeLessThanOrEqual(0.9);
    const wav = readFileSync(join(REPO, 'vault/audio/impacts/sub_drop_85_30_mono_48k16.wav'));
    const v = new DataView(wav.buffer, wav.byteOffset);
    expect([v.getUint16(22, true), v.getUint32(24, true), v.getUint16(34, true), v.getUint32(40, true)]).toEqual([1, 48000, 16, 16320 * 2]);
    expect(v.getInt16(44 + 2 * 1000, true)).toBe(Math.round(sub[1000] * 32767));
    // Both WAVs fit the 32 KB vault cap (and so the repo-wide 35 KB file cap).
    for (const f of ['impacts/sub_drop_85_30_mono_48k16.wav', 'ir/small_stone_chamber_stereo_48k16.wav']) expect(readFileSync(join(REPO, 'vault/audio', f)).length).toBeLessThanOrEqual(32 * 1024);

    const { l, r } = renderStoneChamberIr();
    let lr = 0, ll = 0, rr = 0;
    for (let i = 0; i < l.length; i++) {
      lr += l[i] * r[i];
      ll += l[i] * l[i];
      rr += r[i] * r[i];
    }
    expect(Math.abs(lr / Math.sqrt(ll * rr))).toBeLessThan(0.3);
    const band = (x: Float32Array, a: number, b: number, hi: boolean): number => {
      let e = 0;
      for (let i = a + 1; i < b; i++) e += hi ? (x[i] - x[i - 1]) ** 2 : x[i] ** 2;
      return e;
    };
    const early = 2400, late = 6000, w = 1200; // 50 ms vs 125 ms, both past the early reflections
    const hfDecay = band(l, late, late + w, true) / band(l, early, early + w, true);
    const fullDecay = band(l, late, late + w, false) / band(l, early, early + w, false);
    expect(hfDecay).toBeLessThan(fullDecay);
  });
});

describe('worker_threads frame-slice pool', () => {
  const worker = new URL('./fixtures/frameWorker.ts', import.meta.url);

  it('fans frames out and delivers them in request order', async () => {
    const frames = [5, 3, 9, 3, 1, 0, 7, 12, 2];
    const got: [number, number, number][] = [];
    await renderFramePool<{ square: number; buf: Uint8Array }>({ worker, frames, workers: 3, workerData: {}, onFrame: (f, d) => void got.push([f, d.square, d.buf[0]]) });
    expect(got).toEqual(frames.map((f) => [f, f * f, f]));
  });

  it('rejects when a worker throws', async () => {
    await expect(renderFramePool({ worker, frames: [1, 2, 9, 4], workers: 2, workerData: { throwOn: 9 }, onFrame: () => {} })).rejects.toThrow(/boom on 9/);
  });
});
