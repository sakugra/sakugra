import { readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { FilmDoc, assertValid, hashFilm, sha256Hex } from '@sakugra/contracts';
import { evalPerspectiveCamera, makePlateLayerSourceProvider } from '@sakugra/pixel-renderer';
import { describe, expect, it } from 'vitest';
import {
  GRID_DUEL_ADAPTER,
  createGridDuelSampleLog,
  type ReplayLog,
} from '../../asset-vault/src/p6/spectatorReplayKit.ts';
import {
  SPECTATOR_BACKGROUND_HEX,
  SPECTATOR_SETTLE_HOLD_FRAMES,
  compileSpectatorReplayFilmDoc,
  renderSpectatorReplayFrame,
  spectatorReplayPlateSources,
} from '../src/film/spectatorReplayFilm.ts';

const FILM_MODULE_PATH = join(import.meta.dirname, '../src/film/spectatorReplayFilm.ts');

describe('spectatorReplayFilm', () => {
  it('compiles a validated 9:16 FilmDoc with impactHitPoints, signalDrivers, hud_overlay, and 4-frame settle hold', () => {
    const log = createGridDuelSampleLog();
    const compiled = compileSpectatorReplayFilmDoc(log, GRID_DUEL_ADAPTER);
    const { filmDoc, frames } = compiled;

    assertValid(FilmDoc, filmDoc);
    expect(filmDoc.header).toMatchObject({ aspect: '9:16', fps: 60, bpm: 120 });
    expect(filmDoc.output).toEqual({ width: 1080, height: 1920, fps: 60 });
    expect(frames).toHaveLength(11);

    // Contiguous beat-synced shots covering 0 .. durationFrames - 1.
    let expectedFrom = 0;
    for (const [idx, shot] of filmDoc.lanes.shots.entries()) {
      expect(shot.fromFrame).toBe(expectedFrom);
      expect(shot.toFrame).toBeGreaterThanOrEqual(shot.fromFrame);
      expect(frames[idx].fromFrame).toBe(shot.fromFrame);
      expect(frames[idx].toFrame).toBe(shot.toFrame);
      expectedFrom = shot.toFrame + 1;
    }
    expect(expectedFrom).toBe(filmDoc.header.durationFrames);

    // Captures (plies 5, 6, 11), check (ply 9), and winning move (ply 11) hit impactHitPoints.
    const expectedHits = [
      frames[4].fromFrame,
      frames[5].fromFrame,
      frames[8].fromFrame,
      frames[10].fromFrame,
    ];
    expect(filmDoc.lanes.sound.impactHitPoints).toEqual(expectedHits);
    expect(filmDoc.lanes.sound.duckHitPoints).toEqual([frames[10].fromFrame]);

    // Stage layers carry ai_generated_pixels: 0, hud_overlay, and eval-swing signalDrivers.
    const stage = filmDoc.lanes.stage!;
    const hudLayer = stage.layers.find((l) => l.kind === 'hud_overlay');
    expect(hudLayer).toBeDefined();
    for (const layer of stage.layers) {
      if (layer.kind === 'photo_plate' || layer.kind === 'video_plate') {
        expect(layer.plate.ai_generated_pixels).toBe(0);
      }
    }
    expect(stage.signalDrivers?.some((d) => d.targetLayerId === 'replay_hud')).toBe(true);
    expect(stage.signalDrivers?.some((d) => d.targetLayerId === 'replay_board')).toBe(true);

    // Decisive final move holds camera steady for 4 settle frames.
    const finalShot = filmDoc.lanes.shots.at(-1)!;
    const finalFrameEntry = frames.at(-1)!;
    expect(finalFrameEntry.settleHoldFrames).toBe(SPECTATOR_SETTLE_HOLD_FRAMES);
    const holdAnchor = evalPerspectiveCamera(finalShot.perspectiveCamera!, finalShot.toFrame - 3);
    for (let f = finalShot.toFrame - 3; f <= finalShot.toFrame; f++) {
      expect(evalPerspectiveCamera(finalShot.perspectiveCamera!, f)).toEqual(holdAnchor);
    }

    expect(hashFilm(filmDoc)).toBe(hashFilm(compileSpectatorReplayFilmDoc(log, GRID_DUEL_ADAPTER).filmDoc));
  });

  it('rejects a tampered stateHash log before emitting a FilmDoc', () => {
    const log = createGridDuelSampleLog();
    const tampered: ReplayLog = {
      ...log,
      moves: log.moves.map((m, idx) => (idx === 2 ? { ...m, stateHash: 'f'.repeat(64) } : m)),
    };
    expect(() => compileSpectatorReplayFilmDoc(tampered, GRID_DUEL_ADAPTER)).toThrow(/stateHash mismatch/);
  });

  it('renders bit-exact deterministic RGBA frames across two fresh calls with >= 22% negative space', () => {
    const log = createGridDuelSampleLog();
    const compiledA = compileSpectatorReplayFilmDoc(log, GRID_DUEL_ADAPTER);
    const compiledB = compileSpectatorReplayFilmDoc(log, GRID_DUEL_ADAPTER);

    const w = 270;
    const h = 480;
    const sampleFrames = [
      compiledA.frames[0].fromFrame,
      compiledA.frames[4].fromFrame + 2,
      compiledA.frames[10].toFrame,
    ];

    const hashesA = sampleFrames.map((f) => sha256Hex(renderSpectatorReplayFrame(compiledA, f, { width: w, height: h }).rgba));
    const hashesB = sampleFrames.map((f) => sha256Hex(renderSpectatorReplayFrame(compiledB, f, { width: w, height: h }).rgba));
    expect(hashesA).toEqual(hashesB);
    expect(new Set(hashesA).size).toBe(sampleFrames.length);

    // Negative space >= 22% and zero #FFE845 anywhere on rendered canvas.
    const finalSurface = renderSpectatorReplayFrame(compiledA, compiledA.frames[10].toFrame, { width: w, height: h });
    const bg = Number.parseInt(SPECTATOR_BACKGROUND_HEX, 16);
    const bgR = (bg >>> 16) & 255;
    const bgG = (bg >>> 8) & 255;
    const bgB = bg & 255;
    let bgCount = 0;
    let hasBannedYellow = false;
    for (let i = 0; i < finalSurface.rgba.length; i += 4) {
      const r = finalSurface.rgba[i];
      const g = finalSurface.rgba[i + 1];
      const b = finalSurface.rgba[i + 2];
      if (r === bgR && g === bgG && b === bgB && finalSurface.rgba[i + 3] === 255) bgCount++;
      if (r === 255 && g === 232 && b === 69) hasBannedYellow = true;
    }
    expect(bgCount / (w * h)).toBeGreaterThanOrEqual(0.22);
    expect(hasBannedYellow).toBe(false);

    // Plate sources wire cleanly into the film's stage layers.
    const plates = spectatorReplayPlateSources(compiledA, w, h);
    const provider = makePlateLayerSourceProvider(plates);
    const boardLayer = compiledA.filmDoc.lanes.stage!.layers.find((l) => l.id === 'replay_board')!;
    const decoded = provider.sourceFor(boardLayer, { frame: sampleFrames[1], pixelsPerUnit: 100 });
    expect(decoded).toBeDefined();
    expect(sha256Hex(decoded!.rgba)).toBe(hashesA[1]);
  });

  it('keeps spectatorReplayFilm.ts browser-clean, <= 35,840 B, LF-only, and detMath-pure', () => {
    const size = statSync(FILM_MODULE_PATH).size;
    const text = readFileSync(FILM_MODULE_PATH, 'utf8');
    expect(size).toBeLessThanOrEqual(35_840);
    expect(text.includes('\r')).toBe(false);
    expect(text).not.toMatch(/from\s+['"]node:/);
    expect(text).not.toMatch(/(from|import\()\s*['"][^'"]*(sakugra-gate|tools\/)/);
    expect(text).not.toMatch(/Math\.(sin|cos|exp|pow|hypot|random)/);
  });
});
