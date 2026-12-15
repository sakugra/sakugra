import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { sha256Hex } from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { applyStyleCartridgeToGbuffer } from '@sakugra/pixel-renderer';
import { p2 } from '@sakugra/asset-vault';
import { renderAcousticSightPlate } from '../../../tools/sakugra-gate/src/acousticSight.ts';
import { REPO_ROOT } from '../src/server/proc.ts';
import { XRAY_FORMATS, XRAY_INK, createXrayShowcaseSpec, renderXrayShowcaseFrame, type XrayRect } from '../src/xrayShowcase/index.ts';
import { masterXrayShowcaseAudio, renderXrayShowcaseToDir } from '../src/xrayShowcase/renderShowcaseMp4.ts';

const { ACTION_COMBO_STATES, bakeActionCombo6Atlas, comboBoxes } = p2;
const STRIKE_CARTRIDGES = ['carved_linocut', 'risograph_2ink', 'comic_halftone_12fps', 'sobel_ascii'] as const;

describe('bakeActionCombo6Atlas: 6 states x 8 directions', () => {
  it('chains idle, walk, run, attack, jump_attack, dodge_roll in order (4 + 5 x 8 keys) and memoizes', () => {
    const a = bakeActionCombo6Atlas();
    expect(a.states.map((s) => s.id)).toEqual([...ACTION_COMBO_STATES]);
    expect(a.states.map((s) => s.count)).toEqual([4, 8, 8, 8, 8, 8]);
    expect(a.dirs).toEqual(['s', 'se', 'e', 'ne', 'n', 'nw', 'w', 'sw']);
    expect(bakeActionCombo6Atlas()).toBe(a);
    expect(a.cell('walk', 3, 5)).toBe(a.cell('walk', 3, 5));
    expect(a.camRays).toHaveLength(8);
    // The walk is grounded: every key keeps at least one foot down, with crisp single-support keys.
    const walk = a.keys.filter((k) => k.state === 'walk');
    expect(walk.every((k) => k.flags.contact_l || k.flags.contact_r)).toBe(true);
    expect(walk.some((k) => k.flags.contact_l !== k.flags.contact_r)).toBe(true);
    // Attack: anticipation -> 1-frame smear -> 2-frame smear+hit hit-stop.
    const atk = a.keys.filter((k) => k.state === 'attack');
    expect(atk[1].flags.smear && !atk[1].flags.hit && atk[1].meta.hold === 1).toBe(true);
    expect(atk[2].flags.smear && atk[2].flags.hit && atk[2].meta.hold === 2).toBe(true);
    // The dodge roll pitches the pelvis through 90, 180 and 270 degrees off the ground contacts.
    expect(a.keys.filter((k) => k.state === 'dodge_roll' && !k.flags.contact_l && !k.flags.contact_r)).toHaveLength(3);
  }, 120_000);

  it('every (state, key, dir) has a silhouette, a hurtbox, in-cell anchors, and a hitbox exactly on blade keys', () => {
    const a = bakeActionCombo6Atlas();
    const W = a.cam.cell_w, H = a.cam.cell_h;
    const inCell = (p: readonly number[]): boolean => p[0] >= 0 && p[1] >= 0 && p[0] < W && p[1] < H;
    for (const s of a.states) {
      for (let k = 0; k < s.count; k++) {
        const key = a.keys[s.start + k];
        for (let d = 0; d < 8; d++) {
          const c = a.cell(s.id, k, d);
          const tag = `${s.id}[${k}] dir ${d}`;
          let body = 0;
          for (let i = 0; i < c.part.length; i++) if (c.part[i]) body++;
          expect(body, tag).toBeGreaterThan(300);
          const [x, y, w, h] = c.hurtbox;
          expect(w > 8 && h > 16 && x >= 0 && y >= 0 && x + w <= W && y + h <= H, tag).toBe(true);
          expect(inCell(c.anchors.CF_Hand_R) && inCell(c.anchors.CF_Foot_L) && inCell(c.anchors.CF_Foot_R), tag).toBe(true);
          if (key.flags.hit || key.flags.smear) expect(c.hitbox && c.hitbox[2] > 0 && c.hitbox[3] > 0, tag).toBe(true);
          else expect(c.hitbox, tag).toBeNull();
        }
      }
    }
    for (const s of ['attack', 'jump_attack'] as const) {
      const impacts = a.keys.filter((k) => k.state === s && k.meta.phase === 'impact');
      expect(impacts.length, s).toBeGreaterThanOrEqual(1);
      for (const k of impacts) for (let d = 0; d < 8; d++) expect(a.cell(s, k.key, d).hitbox, `${s}[${k.key}] dir ${d}`).not.toBeNull();
    }
  }, 120_000);

  it('the Verlet scarf and obi carry one continuous particle state across every state boundary', () => {
    const a = bakeActionCombo6Atlas();
    expect(a.clothPieces.map((p) => p.rows)).toEqual([9, 10, 6, 7]);
    const step = (i: number): number => {
      let m = 0;
      a.keys[i].cloth.forEach((c, pi) => {
        const b = a.keys[i - 1].cloth[pi];
        for (let j = 0; j < c.length; j += 3) m = Math.max(m, Math.hypot(c[j] - b[j], c[j + 1] - b[j + 1], c[j + 2] - b[j + 2]));
      });
      return m;
    };
    for (const k of a.keys) for (const c of k.cloth) expect(c.every(Number.isFinite)).toBe(true);
    for (const s of a.states.slice(1)) {
      // No reset pop: the first key of a state moves the cloth no more than half a metre from the last key before it.
      expect(step(s.start), `${s.id} boundary`).toBeLessThan(0.5);
      expect(step(s.start), `${s.id} boundary`).toBeGreaterThan(0);
    }
    // The sprint really trails the scarf: the tip sits behind the neck pin on every run key.
    for (const k of a.keys.filter((x) => x.state === 'run')) {
      const scarf = k.cloth[0];
      const n = scarf.length / 3;
      expect(scarf[(n - 1) * 3 + 2], `run key ${k.key}`).toBeLessThan(scarf[2]);
    }
  }, 120_000);

  it('pixel-locked hitbox invariance: B08 / B10 / D18 / C11 shade the attack impact cell differently, boxes and CF_Hand_R stay bit-identical', () => {
    const a = bakeActionCombo6Atlas();
    const k = a.keys.find((x) => x.state === 'attack' && x.flags.hit)!;
    for (let d = 0; d < 8; d += 2) {
      const c = a.cell('attack', k.key, d);
      const before = JSON.stringify({ hurtbox: c.hurtbox, hitbox: c.hitbox, hand: c.anchors.CF_Hand_R });
      const shas = new Set<string>();
      for (const id of STRIKE_CARTRIDGES) {
        const img = applyStyleCartridgeToGbuffer(id, c.gbuffer, { ground: false });
        shas.add(sha256Hex(img.rgba));
        const re = comboBoxes(c.part, c.width, c.height, k.flags);
        expect(JSON.stringify({ hurtbox: re.hurtbox, hitbox: re.hitbox ?? c.hitbox, hand: a.cell('attack', k.key, d).anchors.CF_Hand_R }), id).toBe(before);
      }
      expect(shas.size).toBe(4);
      expect(c.hitbox).not.toBeNull();
    }
  }, 120_000);
});

const nonBlank = (f: { width: number; rgba: Uint8Array }, r: XrayRect): number => {
  let n = 0;
  const [o0, o1, o2] = XRAY_INK.obsidian;
  for (let y = r.y; y < r.y + r.h; y += 2) for (let x = r.x; x < r.x + r.w; x += 2) {
    const o = (y * f.width + x) * 4;
    if (Math.abs(f.rgba[o] - o0) + Math.abs(f.rgba[o + 1] - o1) + Math.abs(f.rgba[o + 2] - o2) > 24) n++;
  }
  return n / Math.ceil(r.w / 2) / Math.ceil(r.h / 2);
};

describe('renderXrayShowcaseFrame: 3 formats x 16:9 / 9:16', () => {
  for (const format of XRAY_FORMATS) {
    for (const aspect of ['16:9', '9:16'] as const) {
      it(`${format} ${aspect}: deterministic, both panes drawn, prompt strip types in`, () => {
        const spec = createXrayShowcaseSpec(format, { aspect, fps: 30, durationSec: 2 });
        expect([spec.width, spec.height]).toEqual(aspect === '16:9' ? [1280, 720] : [720, 1280]);
        const f0 = renderXrayShowcaseFrame(spec, 0);
        const mid = renderXrayShowcaseFrame(spec, 45);
        const again = renderXrayShowcaseFrame(spec, 45);
        expect(sha256Hex(again.rgba)).toBe(sha256Hex(mid.rgba));
        expect(mid.rgba.length).toBe(spec.width * spec.height * 4);
        const L = mid.telemetry.layout;
        expect(L.strip.h).toBeGreaterThanOrEqual(48);
        expect(L.strip.h).toBeLessThanOrEqual(56);
        expect(nonBlank(mid, L.left)).toBeGreaterThan(0.02);
        expect(nonBlank(mid, L.right)).toBeGreaterThan(0.02);
        if (aspect === '16:9') expect(L.right.x).toBe(L.left.x + L.left.w);
        else expect(L.right.y).toBe(L.left.y + L.left.h);
        expect(f0.telemetry.promptChars).toBe(0);
        expect(mid.telemetry.promptChars).toBeGreaterThan(40);
        expect(mid.telemetry.litStages).toBeGreaterThan(f0.telemetry.litStages);
        const s = L.strip;
        const strip = (fr: typeof f0): string => sha256Hex(fr.rgba.subarray(0, s.h * spec.width * 4));
        expect(strip(mid)).not.toBe(strip(f0));
        expect(mid.telemetry.ai_generated_pixels).toBe(0);
        for (const r of [mid.telemetry.focus.left, mid.telemetry.focus.right]) expect(r.x >= 0 && r.y >= 0 && r.x + r.w <= spec.width && r.y + r.h <= spec.height).toBe(true);
      }, 120_000);
    }
  }

  it('sprite arena: rotates through all 8 directions and hot-swaps B08 -> B10 -> D18 -> C11', () => {
    const spec = createXrayShowcaseSpec('sprite_arena_8dir', { fps: 10, durationSec: 8 });
    const dirs = new Set<number>(), carts: string[] = [];
    for (let f = 0; f < 80; f += 2) {
      const t = renderXrayShowcaseFrame(spec, f).telemetry;
      dirs.add(t.detail.dir as number);
      if (carts[carts.length - 1] !== t.cartridgeId) carts.push(t.cartridgeId);
    }
    expect(dirs.size).toBe(8);
    expect(carts).toEqual([...STRIKE_CARTRIDGES]);
  }, 120_000);
});

describe('renderXrayShowcaseToDir + Gate 9 score', () => {
  it('the 6.0 s format-matched score passes the acoustic sight plate', () => {
    const audio = masterXrayShowcaseAudio(createXrayShowcaseSpec('cinema_portal_audio', { durationSec: 6 }));
    expect(audio.sampleRate).toBe(48000);
    const plate = renderAcousticSightPlate(audio.wavBytes);
    expect(plate.report.failures).toEqual([]);
    expect(plate.report.pass).toBe(true);
  }, 120_000);

  it.skipIf(!resolveFfmpegPath())('writes mp4, 48k wav, hero, 12x 2-up crop, xray.json and a zero-AI receipt', async () => {
    const out = mkdtempSync(join(REPO_ROOT, '.tools/tmp', 'xray-export-'));
    try {
      const spec = createXrayShowcaseSpec('sprite_arena_8dir', { width: 640, height: 360, fps: 30, durationSec: 1.5, slug: 'xray-fast' });
      const r = await renderXrayShowcaseToDir(spec, { exportRoot: out });
      expect(r.frames).toBe(45);
      const read = (rel: string): Uint8Array => new Uint8Array(readFileSync(join(out, rel)));
      const mp4 = read(r.files.mp4);
      expect(String.fromCharCode(...mp4.subarray(4, 8))).toBe('ftyp');
      expect(String.fromCharCode(...read(r.files.wav).subarray(0, 4))).toBe('RIFF');
      for (const png of [r.files.hero, r.files.crop]) expect([...read(png).subarray(1, 4)]).toEqual([80, 78, 71]);
      const crop = read(r.files.crop);
      const dv = new DataView(crop.buffer, crop.byteOffset);
      expect(dv.getUint32(16) % 12).toBe(0);
      expect(dv.getUint32(20) % 12).toBe(0);
      const prov = JSON.parse(readFileSync(join(out, r.files.provenance), 'utf8'));
      expect(prov.ai_generated_pixels).toBe(0);
      expect(prov.ai_generated_samples).toBe(0);
      expect(prov.zero_ai_attestation.ai_generated_samples).toBe(0);
      const json = JSON.parse(readFileSync(join(out, r.files.json), 'utf8'));
      expect(json.spec.slug).toBe('xray-fast');
      expect(json.hero.ai_generated_pixels).toBe(0);
      expect(r.sha256.mp4).toBe(sha256Hex(mp4));
      expect(r.integratedLufs).toBeCloseTo(-14, 0);
      expect(r.truePeakDbTp).toBeLessThanOrEqual(-1);
    } finally {
      rmSync(out, { recursive: true, force: true });
    }
  }, 300_000);
});

describe('source hygiene', () => {
  it('new files stay under 30 KB, UTF-8 LF, and never name the legacy scope or the banned yellow', () => {
    const files = [
      'packages/asset-vault/src/p2/statesCombo6.ts',
      ...['types', 'chromeAndExploded', 'formatASpriteArena', 'formatBWebAndFormatCCinema', 'renderShowcaseMp4', 'index'].map((f) => `packages/studio-app/src/xrayShowcase/${f}.ts`),
      'packages/studio-app/test/xray-showcase-engine.test.ts',
    ];
    for (const f of files) {
      const p = join(REPO_ROOT, f);
      expect(existsSync(p), f).toBe(true);
      const b = readFileSync(p);
      expect(b.length, f).toBeLessThan(30_720);
      const s = b.toString('utf8');
      expect(s, f).not.toContain('\r');
      // The display name is case-exact (the `@sakugra/*` workspace scope is allowed); the banned yellow in any case.
      expect(s, f).not.toMatch(new RegExp('Crown' + 'Forge'));
      expect(s, f).not.toMatch(new RegExp('FFE8' + '45', 'i'));
    }
    expect(readFileSync(join(REPO_ROOT, 'packages/studio-app/src/xrayShowcase/index.ts'), 'utf8')).not.toMatch(/from '(node:|\.\/renderShowcaseMp4)/);
  });
});
