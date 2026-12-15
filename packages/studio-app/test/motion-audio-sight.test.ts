import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { hasFfmpeg, resolveGodotPath } from '@sakugra/contracts/node-host';
import { createWallStreetLightspeedCinemaDoc } from '@sakugra/cinema-gpu';
import { describe, expect, it } from 'vitest';
import { SAKUGRA_MCP_TOOLS, callSakugraTool } from '../src/mcp.ts';
import { REPO_ROOT } from '../src/server/proc.ts';

const HAS_VULKAN_HOST = existsSync(resolveGodotPath()) && hasFfmpeg();

describe('v2.3.0 Temporal, Motion & Acoustic Sight (16 MCP tools, cf_motion_audio_plate & cf_critique_cut)', () => {
  it('exposes all 16 MCP tools and passes silent-read, broadband foley & 9:16 safe-zone gates on flagship CinemaSceneDoc', async () => {
    expect(SAKUGRA_MCP_TOOLS.length).toBe(16);

    const sandbox = join(REPO_ROOT, '.tools', 'tmp', 'test_motion_audio_plate');
    mkdirSync(sandbox, { recursive: true });
    try {
      const cleanDoc = createWallStreetLightspeedCinemaDoc({ durationSec: 9.6, aspect: '9:16' });
      const res = await callSakugraTool(
        'cf_motion_audio_plate',
        { cinemaDoc: cleanDoc, focusSec: 3.1, outRelPath: 'wall_street_plate.png' },
        { exportRoot: sandbox },
      );
      expect(res.structured.ok).toBe(true);
      expect(existsSync(join(sandbox, '_diagnostics', 'wall_street_plate.png'))).toBe(true);

      const tel = res.structured.telemetry as {
        pass: boolean;
        motion: { hasBulletTimeOrRewind: boolean; envelopeJitterIndex: number };
        acoustics: { broadbandRich: boolean; integratedLufs: number };
        pacing: { maxCardWords: number; maxHoldSec: number; safeZoneClean: boolean };
        acousticSight: { pass: boolean; spectralPass: boolean; failures: string[] } & Record<'sub250Pct' | 'lraLu' | 'subSideMidDb' | 'airSideMidDb' | 'maxTransientCrestDb' | 'vacuumCount' | 'centroidHz', number>;
      };
      // Gate 9 S4.2 acoustic sight summary of the same mastered mix rides along in the telemetry.
      const sight = tel.acousticSight;
      expect(Object.keys(sight).sort()).toEqual(['airSideMidDb', 'centroidHz', 'failures', 'lraLu', 'maxTransientCrestDb', 'pass', 'spectralPass', 'sub250Pct', 'subSideMidDb', 'vacuumCount']);
      for (const k of ['sub250Pct', 'lraLu', 'subSideMidDb', 'airSideMidDb', 'maxTransientCrestDb', 'vacuumCount', 'centroidHz'] as const) expect(Number.isFinite(sight[k]), k).toBe(true);
      expect(sight.sub250Pct).toBeGreaterThanOrEqual(0);
      expect(sight.sub250Pct).toBeLessThanOrEqual(100);
      expect(sight.pass).toBe(sight.failures.length === 0);
      expect(sight.failures.every((f) => /^(spectral|dynamics|stereo)\./.test(f))).toBe(true);
      expect(tel.pass).toBe(true);
      expect(tel.motion.hasBulletTimeOrRewind).toBe(true);
      expect(tel.motion.envelopeJitterIndex).toBeLessThan(0.1);
      expect(tel.acoustics.broadbandRich).toBe(true);
      expect(tel.pacing.maxCardWords).toBeLessThanOrEqual(7);
      expect(tel.pacing.maxHoldSec).toBeGreaterThanOrEqual(3.0);
      expect(tel.pacing.safeZoneClean).toBe(true);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  });

  it('flags silent-read word overflow (>7 words), short payoff hold (<3.0s), and 9:16 UI safe-zone violations', async () => {
    const badDoc = createWallStreetLightspeedCinemaDoc({ durationSec: 7.2, aspect: '9:16' });
    // Shrink every cut & card below 3.0s, put 11 words on a silent card, and push anchorYFrac=0.92 into bottom UI chrome
    badDoc.cameraCuts = [
      { id: 'c0', start: 0, end: 2.4, rigId: 'rig_earth_dive', transition: 'HARD_CUT', label: 'Fast 1' },
      { id: 'c1', start: 2.4, end: 4.8, rigId: 'rig_prism_bullet_orbit', transition: 'FLASH_CUT', label: 'Fast 2' },
      { id: 'c2', start: 4.8, end: 7.2, rigId: 'rig_dish_vertigo', transition: 'WHIP_BLUR', label: 'Fast 3' },
    ];
    for (const node of badDoc.nodes) {
      if (node.kind === 'HUD_CALLOUT' && node.hud) {
        node.hud.headline = 'THIS SILENT CAPTION HAS WAY TOO MANY WORDS TO READ FAST';
        node.hud.startSec = 0.25;
        node.hud.endSec = 1.8;
        node.hud.anchorYFrac = 0.86;
      }
    }

    const res = await callSakugraTool('cf_motion_audio_plate', { cinemaDoc: badDoc });
    expect(res.structured.ok).toBe(false);
    const findings = (res.structured.telemetry as { pacing: { findings: { code: string }[] } }).pacing.findings.map((f) => f.code);
    expect(findings).toContain('SILENT_READ_WORD_OVERFLOW');
    expect(findings).toContain('SAFE_ZONE_VIOLATION');
    expect(findings).toContain('INSUFFICIENT_PAYOFF_HOLD');
  });

  it.runIf(HAS_VULKAN_HOST)('emits a true 60fps lightweight review .mp4 + 48kHz .wav via cf_critique_cut', async () => {
    const sandbox = join(REPO_ROOT, '.tools', 'tmp', 'test_critique_cut');
    mkdirSync(sandbox, { recursive: true });
    try {
      const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 4.8, aspect: '9:16', slug: 'critique_slice' });
      const res = await callSakugraTool(
        'cf_critique_cut',
        { cinemaDoc: doc, maxFrames: 24 },
        { exportRoot: sandbox },
      );
      expect(res.structured.ok).toBe(true);
      expect(res.structured.fps).toBe(60);
      expect(res.structured.width).toBe(360);
      expect(res.structured.height).toBe(640);
      expect(existsSync(String(res.structured.reviewMp4Path))).toBe(true);
      expect(existsSync(String(res.structured.reviewWavPath))).toBe(true);
    } finally {
      rmSync(sandbox, { recursive: true, force: true });
    }
  }, 60_000);
});
