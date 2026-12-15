import { describe, expect, it } from 'vitest';
import {
  FILM_SCHEMA_VERSION, FILM_TRANSITIONS, FilmDoc, SAMPLE_RATE, SAMPLES_PER_FRAME, STYLE_CARTRIDGES, VIDEO_FPS,
  assertValid, hashFilm, sha256Hex, type FilmShot, type ShotPeelSpec,
} from '@sakugra/contracts';
import { applyStyleCartridgeToGbuffer } from '@sakugra/pixel-renderer';
import {
  FILM_TRANSITION_FRAMES, filmPassesToGbuffer, listFilmStyleCuts, renderFilmShotStyleCut, resolveFilmFrameState,
  styleCartridgeIdForCode, type FilmFramePasses,
} from '../src/film/filmTimeline.ts';
import {
  PEEL_STAGE_LABELS, buildBareRigWireframe, buildShotPeelStagePlate, renderShotPeelFrame, type PeelStage, type ShotPeelPasses,
} from '../src/film/shotPeel.ts';
import { RECEIPT_SEAL_TEXT, renderReceiptCardFrame } from '../src/film/receiptCardRender.ts';

const CODES = ['A01', 'B06', 'B07', 'C11', 'C13', 'D16', 'D18', 'D20', 'E21', 'E24', 'F29', 'F33'];
const SHOT_FRAMES = 70; // 12 x 70 = 840 frames = 14 s @ 60 fps
const camera = { id: 'fixed', name: 'Fixed', position: [0, 0, 4], target: [0, 0, 0], fov: 40, rollDeg: 0, handheldShake: 0 } as const;

function twelveStyleFilm(): FilmDoc {
  const shots: FilmShot[] = CODES.map((code, i) => ({
    id: `cut_${code.toLowerCase()}`,
    fromFrame: i * SHOT_FRAMES,
    toFrame: (i + 1) * SHOT_FRAMES - 1,
    camera: { ...camera, position: [...camera.position], target: [...camera.target] },
    cartridgeId: styleCartridgeIdForCode(code)!,
    transition: FILM_TRANSITIONS[i % FILM_TRANSITIONS.length],
  }));
  shots[10].peel = { fromFrame: 710, toFrame: 760, direction: 'styled_to_rig', wipeAxis: 'x' };
  shots[11].receiptCard = { fromFrame: 780, toFrame: 839, title: 'Twelve Cuts', showHash: true, showZeroAiBadge: true };
  const film: FilmDoc = {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'twelve_cuts', title: 'Twelve Cuts', fps: VIDEO_FPS, aspect: '9:16', durationFrames: 840 },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots,
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
      edit: {
        captions: [{ id: 'open', fromFrame: 0, toFrame: 59, text: 'Twelve cuts' }],
        events: [{ kind: 'blackout_punch', fromFrame: 139, durationFrames: 2 }],
      },
    },
  };
  assertValid(FilmDoc, film);
  return film;
}

/** Full-frame subject: a two-part sphere on a ground part, cast shadow on the right third. */
function makePasses(w: number, h: number): FilmFramePasses {
  const n = w * h;
  const baseToneRgba = new Uint8Array(n * 4);
  const normalRgba = new Uint8Array(n * 4);
  const shadowMask = new Uint8Array(n);
  const partIds = new Uint16Array(n);
  const cx = w / 2;
  const cy = h / 2;
  const r = Math.min(w, h) * 0.38;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const k = y * w + x;
      const dx = (x + 0.5 - cx) / r;
      const dy = (y + 0.5 - cy) / r;
      const d2 = dx * dx + dy * dy;
      const disc = d2 < 1;
      const nz = disc ? Math.sqrt(1 - d2) : 0.8;
      const nx = disc ? dx : 0;
      const ny = disc ? -dy : 0.6;
      normalRgba.set([Math.round((nx + 1) * 127.5), Math.round((ny + 1) * 127.5), Math.round((nz + 1) * 127.5), 255], k * 4);
      baseToneRgba.set(disc ? [200, 120, 80, 255] : [90, 110, 140, 255], k * 4);
      partIds[k] = disc ? (dy < 0 ? 2 : 3) : 1;
      shadowMask[k] = x > w * 0.66 ? 70 : 255;
    }
  }
  return { width: w, height: h, baseToneRgba, normalRgba, shadowMask, partIds };
}

function countBanned(rgba: Uint8Array): number {
  let n = 0;
  for (let i = 0; i < rgba.length; i += 4) if (rgba[i] === 0xff && rgba[i + 1] === 0xe8 && rgba[i + 2] === 0x45) n++;
  return n;
}

function px(rgba: Uint8Array, w: number, x: number, y: number): number[] {
  const i = (y * w + x) * 4;
  return [rgba[i], rgba[i + 1], rgba[i + 2], rgba[i + 3]];
}

describe('S2c film timeline: 12-style timed cuts', () => {
  const film = twelveStyleFilm();
  const ids = CODES.map((c) => styleCartridgeIdForCode(c)!);

  it('resolves numbered codes A01..F33 to 33 distinct canonical cartridges', () => {
    const all = STYLE_CARTRIDGES.map((_, i) => styleCartridgeIdForCode(`${'ABCDEF'[Math.min(5, Math.floor(i / 5))]}${String(i + 1).padStart(2, '0')}`));
    expect(new Set(all).size).toBe(33);
    expect(all.every((id) => id !== undefined)).toBe(true);
    expect(styleCartridgeIdForCode('b06')).toBe('dore_engraving');
    expect(styleCartridgeIdForCode('Z99')).toBeUndefined();
  });

  it('switches cartridges exactly on the 11 cut frames across 840 frames', () => {
    expect(film.header.durationFrames / VIDEO_FPS).toBe(14);
    const switches: number[] = [];
    let prev = '';
    for (let f = 0; f < 840; f++) {
      const s = resolveFilmFrameState(film, f);
      expect(s.cartridgeId).toBe(ids[Math.floor(f / SHOT_FRAMES)]);
      if (prev && s.cartridgeId !== prev) switches.push(f);
      expect(s.isCutFrame).toBe(f > 0 && f % SHOT_FRAMES === 0);
      prev = s.cartridgeId;
    }
    expect(switches).toEqual([70, 140, 210, 280, 350, 420, 490, 560, 630, 700, 770]);
    expect(listFilmStyleCuts(film).map((c) => c.cartridgeCode)).toEqual(CODES);
  });

  it('reports shot progress, transition, peel, receipt card, captions and edit events', () => {
    const cut = resolveFilmFrameState(film, 140);
    expect(cut).toMatchObject({ shotIndex: 2, localFrame: 0, shotProgress: 0, cartridgeCode: 'B07', previousCartridgeId: ids[1] });
    expect(cut.transition).toBe(FILM_TRANSITIONS[2]);
    expect(cut.transitionProgress).toBe(FILM_TRANSITION_FRAMES[cut.transition] === 0 ? 1 : 0);
    expect(cut.editEvents.map((e) => e.kind)).toEqual(['blackout_punch']);
    expect(resolveFilmFrameState(film, 209).shotProgress).toBe(1);
    expect(resolveFilmFrameState(film, 0)).toMatchObject({ transitionProgress: 1, isCutFrame: false, previousCartridgeId: undefined });
    expect(resolveFilmFrameState(film, 30).captions.map((c) => c.id)).toEqual(['open']);
    expect(resolveFilmFrameState(film, 60).captions).toEqual([]);
    expect(resolveFilmFrameState(film, 705).peel).toBeUndefined();
    expect(resolveFilmFrameState(film, 735).peel?.progress).toBe(0.5);
    expect(resolveFilmFrameState(film, 765).peel?.progress).toBe(1);
    expect(resolveFilmFrameState(film, 779).receiptCard).toBeUndefined();
    expect(resolveFilmFrameState(film, 800).receiptCard?.title).toBe('Twelve Cuts');
    expect(() => resolveFilmFrameState(film, 840)).toThrow(RangeError);
    expect(() => resolveFilmFrameState(film, -1)).toThrow(RangeError);
  });

  it('renders each cut through its own cartridge, settled frames byte-equal to the bridge', () => {
    const passes = makePasses(64, 64);
    const gbuf = filmPassesToGbuffer(passes);
    const hashes = new Set<string>();
    for (let i = 0; i < CODES.length; i++) {
      const state = resolveFilmFrameState(film, i * SHOT_FRAMES + 30);
      const settled = renderFilmShotStyleCut({ source: passes, ...state });
      expect(settled.transitionProgress).toBe(1);
      expect(settled.cartridgeCode).toBe(CODES[i]);
      const direct = applyStyleCartridgeToGbuffer(ids[i], gbuf);
      expect(sha256Hex(settled.image.rgba)).toBe(sha256Hex(direct.rgba));
      hashes.add(sha256Hex(settled.image.rgba));
      if (i > 0) {
        const cutState = resolveFilmFrameState(film, i * SHOT_FRAMES);
        const a = renderFilmShotStyleCut({ source: passes, ...cutState });
        const b = renderFilmShotStyleCut({ source: gbuf, ...cutState });
        expect(sha256Hex(a.image.rgba)).toBe(sha256Hex(b.image.rgba));
        if (cutState.transition !== 'HARD_CUT') {
          expect(a.transitionProgress).toBe(0);
          expect(sha256Hex(a.image.rgba)).not.toBe(sha256Hex(settled.image.rgba));
        }
      }
    }
    expect(hashes.size).toBe(12);
  });

  it('can cut to every one of the 33 cartridges', () => {
    const passes = makePasses(48, 48);
    for (const c of STYLE_CARTRIDGES) {
      const cut = renderFilmShotStyleCut({
        source: passes, shot: { id: 'probe', cartridgeId: c.id, transition: 'DATAMOSH_BLEED' }, localFrame: 3, previousCartridgeId: 'dore_engraving',
      });
      expect(cut.image.rgba.length).toBe(48 * 48 * 4);
      expect(cut.image.rgba.some((v, i) => i % 4 === 3 && v > 0)).toBe(true);
    }
  });
});

describe('S2c styled-to-bare-rig peel', () => {
  const W = 96;
  const base = makePasses(W, W);
  const cartridgeRgba = renderFilmShotStyleCut({
    source: base, shot: { id: 'peel', cartridgeId: 'dore_engraving', transition: 'HARD_CUT' }, apply: { ground: true },
  }).image.rgba;
  const passes: ShotPeelPasses = { ...base, cartridgeRgba };
  const plates = Object.fromEntries((Object.keys(PEEL_STAGE_LABELS) as PeelStage[]).map((s) => [s, buildShotPeelStagePlate(passes, s)])) as Record<PeelStage, Uint8Array>;
  const peelSpec = (wipeAxis: ShotPeelSpec['wipeAxis'], direction: ShotPeelSpec['direction'] = 'styled_to_rig'): ShotPeelSpec =>
    ({ fromFrame: 0, toFrame: 100, direction, wipeAxis });
  // [far-revealed, mid, not-yet-peeled] samples at 50% progress; fronts sit at u = 0.68, 0.56, 0.44, 0.32.
  const samples = {
    x: [[4, 48], [46, 48], [90, 48]],
    y: [[48, 4], [48, 46], [48, 90]],
    radial: [[47, 47], [82, 47], [2, 2]],
  } as const;

  it('labels the albedo pass Base Tone and builds five distinct stage plates', () => {
    expect(PEEL_STAGE_LABELS.base_tone).toBe('Base Tone');
    expect(Object.values(PEEL_STAGE_LABELS).join(' ')).not.toMatch(/diffuse/i);
    expect(new Set(Object.values(plates).map((p) => sha256Hex(p))).size).toBe(5);
    expect(sha256Hex(buildBareRigWireframe(base))).toBe(sha256Hex(plates.bare_rig));
    expect(() => buildShotPeelStagePlate(base, 'cartridge')).toThrow(/cartridgeRgba/);
  });

  for (const axis of ['x', 'y', 'radial'] as const) {
    it(`peels cartridge -> bare rig along ${axis} and back`, () => {
      const spec = peelSpec(axis);
      expect(sha256Hex(renderShotPeelFrame(passes, spec, 0).rgba)).toBe(sha256Hex(plates.cartridge));
      expect(sha256Hex(renderShotPeelFrame(passes, spec, 100).rgba)).toBe(sha256Hex(plates.bare_rig));

      const mid = renderShotPeelFrame(passes, spec, 50, { marks: false }).rgba;
      const [rev, middle, ahead] = samples[axis];
      expect(px(mid, W, rev[0], rev[1])).toEqual(px(plates.bare_rig, W, rev[0], rev[1]));
      expect(px(mid, W, middle[0], middle[1])).toEqual(px(plates.normals_shadow, W, middle[0], middle[1]));
      expect(px(mid, W, ahead[0], ahead[1])).toEqual(px(plates.cartridge, W, ahead[0], ahead[1]));

      const back = renderShotPeelFrame(passes, peelSpec(axis, 'rig_to_styled'), 50, { marks: false }).rgba;
      expect(px(back, W, rev[0], rev[1])).toEqual(px(plates.cartridge, W, rev[0], rev[1]));
      expect(px(back, W, ahead[0], ahead[1])).toEqual(px(plates.bare_rig, W, ahead[0], ahead[1]));

      const marked = renderShotPeelFrame(passes, spec, 50).rgba;
      const again = renderShotPeelFrame(passes, spec, 50).rgba;
      expect(sha256Hex(marked)).toBe(sha256Hex(again));
      let same = 0;
      for (let i = 0; i < marked.length; i += 4) if (marked[i] === mid[i] && marked[i + 1] === mid[i + 1] && marked[i + 2] === mid[i + 2]) same++;
      expect(same).toBeLessThan(W * W);
      // Five 7 px pass ticks on a 96 px plate cover about a third of it; marks must never repaint the rest.
      expect(same).toBeGreaterThan(W * W * 0.55);
      for (const img of [mid, back, marked]) expect(countBanned(img)).toBe(0);
    });
  }

  it('walks every stage in order at the left edge of an x wipe', () => {
    const spec = peelSpec('x', 'styled_to_rig');
    const order: PeelStage[] = ['cartridge', 'cloth_keypose', 'normals_shadow', 'base_tone', 'bare_rig'];
    const seen: PeelStage[] = [];
    for (let f = 0; f <= 100; f += 2) {
      const img = renderShotPeelFrame(passes, spec, f, { marks: false }).rgba;
      const hit = order.find((s) => px(img, W, 0, 48).join() === px(plates[s], W, 0, 48).join())!;
      if (seen.at(-1) !== hit) seen.push(hit);
    }
    expect(seen).toEqual(order);
  });
});

describe('S2c closing zero-AI receipt card', () => {
  const film = twelveStyleFilm();
  const spec = film.lanes.shots[11].receiptCard!;

  for (const [w, h] of [[1080, 1920], [540, 960], [960, 540]] as const) {
    it(`renders ${w}x${h} byte-identically twice with ai_generated_pixels 0`, () => {
      const a = renderReceiptCardFrame({ spec, width: w, height: h, film, frame: 839 });
      const b = renderReceiptCardFrame({ spec, width: w, height: h, film, frame: 839 });
      expect(a.ai_generated_pixels).toBe(0);
      expect(a.ai_generated_samples).toBe(0);
      expect(a.sha256).toBe(b.sha256);
      expect(sha256Hex(a.image.rgba)).toBe(a.sha256);
      expect(Buffer.from(a.image.rgba).equals(Buffer.from(b.image.rgba))).toBe(true);
      expect([a.image.width, a.image.height]).toEqual([w, h]);
      expect(a.proofDigest).toBe(hashFilm(film));
      expect(a.cartridgeCount).toBe(12);
      expect(countBanned(a.image.rgba)).toBe(0);
      expect(px(a.image.rgba, w, 0, 0)).toEqual([0xf7, 0xf3, 0xea, 255]);
      const colours = new Set<string>();
      for (let i = 0; i < a.image.rgba.length; i += 4) colours.add(`${a.image.rgba[i]},${a.image.rgba[i + 1]},${a.image.rgba[i + 2]}`);
      for (const c of ['214,54,31', '30,63,115', '20,19,17']) expect(colours.has(c)).toBe(true);
    });
  }

  it('presses the seal in, honours the badge and hash toggles, and rejects bad digests', () => {
    expect(RECEIPT_SEAL_TEXT).toBe('SAKUGRA ZERO-AI RECEIPT');
    const settled = renderReceiptCardFrame({ spec, width: 540, height: 960, film });
    expect(renderReceiptCardFrame({ spec, width: 540, height: 960, film, frame: 839 }).sha256).toBe(settled.sha256);
    expect(renderReceiptCardFrame({ spec, width: 540, height: 960, film, frame: 780 }).sha256).not.toBe(settled.sha256);
    expect(renderReceiptCardFrame({ spec: { ...spec, showZeroAiBadge: false }, width: 540, height: 960, film }).sha256).not.toBe(settled.sha256);
    expect(renderReceiptCardFrame({ spec: { ...spec, showHash: false }, width: 540, height: 960, film }).sha256).not.toBe(settled.sha256);
    const digest = 'ab'.repeat(32);
    const bare = renderReceiptCardFrame({ spec, width: 540, height: 960, proofDigest: digest, cartridgeIds: ['dore_engraving', 'dore_engraving', 'sobel_ascii'] });
    expect(bare).toMatchObject({ proofDigest: digest, cartridgeCount: 2, title: 'Twelve Cuts' });
    expect(() => renderReceiptCardFrame({ spec, width: 540, height: 960, proofDigest: 'XYZ' })).toThrow(/proofDigest/);
  });
});
