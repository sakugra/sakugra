/**
 * Unit tests for W2-D:
 * - `receiptCardRender.ts` `standard` vs `social-safe` modes, `receiptCardLayout`, and `ai_generated_pixels === 0` guard
 * - `receiptMode` threading through `mcp/filmFrame.ts` and `film/filmEditRunner.ts`
 * - `cliCommandsWorkspace.ts` `runInitWorkspace`
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import {
  FILM_SCHEMA_VERSION, SAMPLE_RATE, SAMPLES_PER_FRAME, VIDEO_FPS, hashFilm, sha256Hex, verifyProvenanceReceipt, type FilmDoc, type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { resolveFfmpegPath } from '@sakugra/contracts/node-host';
import { HUMAN_MCP_TOOLS, callSakugraPluginTool } from '../src/mcpPluginServer.ts';
import { runInitWorkspace } from '../src/cliCommandsWorkspace.ts';
import { renderFilmDocTimeline, type FilmEditRunnerOptions } from '../src/film/filmEditRunner.ts';
import {
  RECEIPT_SOCIAL_LINES, RECEIPT_SOCIAL_MIN_TEXT_FRAC, receiptCardLayout, renderReceiptCardFrame,
} from '../src/film/receiptCardRender.ts';
import { renderTimelineFrame } from '../src/mcp/filmFrame.ts';

const TMP = mkdtempSync(join(tmpdir(), 'sakugra-w2d-receipt-ws-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

function sampleFilm(durationFrames = 4): FilmDoc {
  return {
    schema_version: FILM_SCHEMA_VERSION,
    header: { slug: 'receipt_mode_test', title: 'Receipt Mode', fps: VIDEO_FPS, aspect: '9:16', durationFrames },
    clock: { sampleRate: SAMPLE_RATE, samplesPerFrame: SAMPLES_PER_FRAME },
    lanes: {
      model: { castRefs: [], propRefs: [] },
      surface: {},
      motion: { poseClipRefs: [], clothClipRefs: [], mocapClipRefs: [] },
      shots: [{
        id: 'shot_1',
        fromFrame: 0,
        toFrame: durationFrames - 1,
        camera: { id: 'fixed', name: 'Fixed', position: [0, 0, 4], target: [0, 0, 0], fov: 40, rollDeg: 0, handheldShake: 0 },
        cartridgeId: 'dore_engraving',
        transition: 'HARD_CUT',
        receiptCard: { fromFrame: durationFrames - 1, toFrame: durationFrames - 1, title: 'Receipt Mode', showHash: true, showZeroAiBadge: true },
      }],
      comp: { postFx: [] },
      sound: { foleyCues: [], duckHitPoints: [], impactHitPoints: [] },
    },
  };
}

function solidPasses(width: number, height: number) {
  const n = width * height;
  const baseToneRgba = new Uint8Array(n * 4);
  const normalRgba = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    baseToneRgba.set([180, 140, 100, 255], i * 4);
    normalRgba.set([128, 128, 255, 255], i * 4);
  }
  return {
    width,
    height,
    baseToneRgba,
    normalRgba,
    shadowMask: new Uint8Array(n).fill(200),
    partIds: new Uint16Array(n).fill(1),
  };
}

describe('W2-D receiptCardRender social-safe mode & layout', () => {
  const film = sampleFilm();
  const spec = film.lanes.shots[0].receiptCard!;
  const digest = '0123456789abcdef'.repeat(4);

  it('keeps default standard mode 100% byte-identical and exposes layout rects for both modes', () => {
    const implicit = renderReceiptCardFrame({ spec, width: 540, height: 960, film, frame: 3 });
    const explicit = renderReceiptCardFrame({ spec, width: 540, height: 960, film, frame: 3, receiptMode: 'standard' });
    expect(explicit.sha256).toBe(implicit.sha256);
    expect(Buffer.from(explicit.image.rgba).equals(Buffer.from(implicit.image.rgba))).toBe(true);

    const stdLayout = receiptCardLayout({ spec, width: 540, height: 960, film });
    expect(stdLayout.mode).toBe('standard');
    expect(stdLayout.minCapPx).toBe(0);
    expect(stdLayout.lines.map((l) => l.text)).toEqual(['AI PIXELS: 0', 'AI SAMPLES: 0', 'CARTRIDGES: 1']);
    expect(stdLayout.seal).toBeDefined();
  });

  it('renders social-safe copy with zero AI token, 12-char digest, >= 4% text floor, and deterministic bytes', () => {
    for (const [w, h] of [[1080, 1920], [540, 960], [960, 540]] as const) {
      const layout = receiptCardLayout({ spec, width: w, height: h, proofDigest: digest, cartridgeIds: ['dore_engraving'], receiptMode: 'social-safe' });
      const minSide = Math.min(w, h);
      const expectedFloor = Math.ceil(minSide * RECEIPT_SOCIAL_MIN_TEXT_FRAC);
      expect(layout.mode).toBe('social-safe');
      expect(layout.minCapPx).toBe(expectedFloor);
      expect(layout.minCapPx).toBeGreaterThanOrEqual(minSide * 0.04);
      expect(layout.lines.map((l) => l.text)).toEqual([...RECEIPT_SOCIAL_LINES]);
      expect(layout.digest?.text).toBe(digest.slice(0, 12));
      expect(layout.digest?.text).toHaveLength(12);

      const copyStrings = [layout.header.text, ...layout.lines.map((l) => l.text), layout.hashLabel?.text ?? '', layout.digest?.text ?? ''];
      for (const s of copyStrings) expect(s).not.toMatch(/\bAI\b/i);

      const textItems = [layout.header, layout.title, ...layout.lines, ...(layout.hashLabel ? [layout.hashLabel] : []), ...(layout.digest ? [layout.digest] : [])];
      for (const item of textItems) {
        expect(item.capPx).toBeGreaterThanOrEqual(minSide * 0.04);
        expect(item.rect[3] - item.rect[1]).toBeGreaterThanOrEqual(minSide * 0.04);
        expect(item.rect[2]).toBeGreaterThan(item.rect[0]);
      }

      const a = renderReceiptCardFrame({ spec, width: w, height: h, proofDigest: digest, cartridgeIds: ['dore_engraving'], receiptMode: 'social-safe' });
      const b = renderReceiptCardFrame({ spec, width: w, height: h, proofDigest: digest, cartridgeIds: ['dore_engraving'], receiptMode: 'social-safe' });
      expect(a.sha256).toBe(b.sha256);
      expect(a.ai_generated_pixels).toBe(0);
      expect(a.ai_generated_samples).toBe(0);
      const std = renderReceiptCardFrame({ spec, width: w, height: h, proofDigest: digest, cartridgeIds: ['dore_engraving'] });
      expect(a.sha256).not.toBe(std.sha256);
    }
  });

  it('requires ai_generated_pixels === 0 before drawing any seal', () => {
    expect(() => renderReceiptCardFrame({
      spec, width: 540, height: 960, proofDigest: digest, cartridgeIds: ['dore_engraving'], receiptMode: 'social-safe', ai_generated_pixels: 1,
    })).toThrow(/ai_generated_pixels !== 0/);
    expect(() => renderReceiptCardFrame({
      spec, width: 540, height: 960, proofDigest: digest, cartridgeIds: ['dore_engraving'], aiGeneratedPixels: 2,
    })).toThrow(/ai_generated_pixels !== 0/);
    // When no seal is drawn (`showZeroAiBadge: false`), it does not trip the seal guard.
    expect(() => renderReceiptCardFrame({
      spec: { ...spec, showZeroAiBadge: false }, width: 540, height: 960, proofDigest: digest, cartridgeIds: ['dore_engraving'], receiptMode: 'social-safe', ai_generated_pixels: 1,
    })).not.toThrow();
  });

  it('threads receiptMode through mcp/filmFrame.ts and film/filmEditRunner.ts', () => {
    const w = 128;
    const h = 128;
    const filmSha256 = hashFilm(film);
    const mcpStd = renderTimelineFrame({ film, filmSha256, width: w, height: h, cartridgeIds: ['dore_engraving'] }, 3);
    const mcpSocial = renderTimelineFrame({ film, filmSha256, width: w, height: h, cartridgeIds: ['dore_engraving'], receiptMode: 'social-safe' }, 3);
    expect(sha256Hex(mcpSocial.rgba)).toBe(renderReceiptCardFrame({
      spec, width: w, height: h, frame: 3, proofDigest: filmSha256, cartridgeIds: ['dore_engraving'], title: film.header.title, receiptMode: 'social-safe',
    }).sha256);
    expect(sha256Hex(mcpSocial.rgba)).not.toBe(sha256Hex(mcpStd.rgba));

    const baseOpts: FilmEditRunnerOptions = {
      width: w,
      height: h,
      sourceForFrame: () => ({ passes: solidPasses(w, h) }),
    };
    const editStd = renderFilmDocTimeline(film, baseOpts);
    const editSocial = renderFilmDocTimeline(film, { ...baseOpts, receiptMode: 'social-safe' });
    expect(editSocial.frameSha256[3]).toBe(renderReceiptCardFrame({
      spec, width: w, height: h, frame: 3, proofDigest: editSocial.shots[0].cacheKey, cartridgeIds: ['dore_engraving'],
      title: film.header.title, receiptMode: 'social-safe',
    }).sha256);
    expect(editSocial.frameSha256[3]).not.toBe(editStd.frameSha256[3]);
    expect(editSocial.frameSha256[0]).toBe(editStd.frameSha256[0]);
  });
});

describe('W2-D runInitWorkspace', () => {
  it('creates exports/, ready/, UTF-8/LF .mcp.json and AGENTS.md in a new or empty dir', () => {
    const target = join(TMP, 'fresh-ws');
    const res = runInitWorkspace(target);
    expect(res.targetDir).toBe(resolve(target));
    expect(statSync(join(target, 'exports')).isDirectory()).toBe(true);
    expect(statSync(join(target, 'ready')).isDirectory()).toBe(true);

    const mcpRaw = readFileSync(join(target, '.mcp.json'), 'utf8');
    expect(mcpRaw.includes('\r')).toBe(false);
    expect(mcpRaw.endsWith('\n')).toBe(true);
    const mcp = JSON.parse(mcpRaw) as { mcpServers: { 'sakugra-atelier': { command: string; args: string[] } } };
    expect(mcp.mcpServers['sakugra-atelier'].command).toBe('node');
    const args = mcp.mcpServers['sakugra-atelier'].args;
    expect(args[0].endsWith(join('packages', 'studio-app', 'src', 'cli.ts'))).toBe(true);
    expect(args.slice(1)).toEqual(['mcp-plugin', '--export-root', join(resolve(target), 'exports')]);

    const agentsRaw = readFileSync(join(target, 'AGENTS.md'), 'utf8');
    expect(agentsRaw.includes('\r')).toBe(false);
    expect(agentsRaw).toContain('Zero-AI');
    expect(agentsRaw).toContain('ai_generated_pixels: 0');
    expect(agentsRaw).toContain('agy-run --');

    const emptyExisting = join(TMP, 'empty-existing');
    mkdirSync(emptyExisting, { recursive: true });
    expect(() => runInitWorkspace(emptyExisting)).not.toThrow();
    expect(existsSync(join(emptyExisting, '.mcp.json'))).toBe(true);
  });

  it('refuses non-empty directories and regular files', () => {
    const nonEmpty = join(TMP, 'non-empty');
    mkdirSync(nonEmpty, { recursive: true });
    writeFileSync(join(nonEmpty, 'keep.txt'), 'do not clobber\n', 'utf8');
    expect(() => runInitWorkspace(nonEmpty)).toThrow(/non-empty/);
    expect(existsSync(join(nonEmpty, '.mcp.json'))).toBe(false);

    const filePath = join(TMP, 'not-a-dir.txt');
    writeFileSync(filePath, 'hello\n', 'utf8');
    expect(() => runInitWorkspace(filePath)).toThrow(/not a directory/);
  });
});

describe('W2-INT CLI & MCP wiring (init-workspace, --receipt-mode, profile: social)', () => {
  const cliPath = fileURLToPath(new URL('../src/cli.ts', import.meta.url));
  const ffmpeg = resolveFfmpegPath();

  it('exposes receiptMode in sakugra_export schema and handles cli init-workspace + --receipt-mode', () => {
    const expTool = HUMAN_MCP_TOOLS.find((t) => t.name === 'sakugra_export')!;
    expect((expTool.inputSchema.properties as Record<string, { enum?: string[] }>).receiptMode?.enum).toEqual(['standard', 'social-safe']);

    const wsDir = join(TMP, 'cli-ws');
    const ok = spawnSync(process.execPath, [cliPath, 'init-workspace', wsDir, '--json'], { encoding: 'utf8', timeout: 15_000 });
    expect(ok.status, ok.stderr).toBe(0);
    expect(JSON.parse(ok.stdout)).toMatchObject({ ok: true, targetDir: resolve(wsDir) });
    expect(existsSync(join(wsDir, '.mcp.json'))).toBe(true);
    expect(existsSync(join(wsDir, 'AGENTS.md'))).toBe(true);

    const dup = spawnSync(process.execPath, [cliPath, 'init-workspace', wsDir], { encoding: 'utf8', timeout: 15_000 });
    expect(dup.status).toBe(1);

    const exportWs = join(TMP, 'cli-agent-export');
    mkdirSync(exportWs, { recursive: true });
    const badMode = spawnSync(process.execPath, [cliPath, 'agent', 'sakugra_describe_studio', '{}', '--receipt-mode', 'invalid'], { encoding: 'utf8', timeout: 15_000 });
    expect(badMode.status).toBe(2);

    const goodMode = spawnSync(process.execPath, [
      cliPath, 'agent', 'sakugra_export',
      JSON.stringify({ format: 'mp4', filmDoc: sampleFilm(4), width: 128, height: 128, name: 'cli-soc' }),
      '--receipt-mode', 'social-safe', '--export-root', exportWs,
    ], { encoding: 'utf8', timeout: 30_000 });
    if (ffmpeg) {
      expect(goodMode.status, goodMode.stderr).toBe(0);
      expect(JSON.parse(goodMode.stdout)).toMatchObject({ ok: true, receiptMode: 'social-safe' });
    } else {
      expect(goodMode.status).toBe(1);
    }
  });

  it.skipIf(!ffmpeg)('threads receiptMode=social-safe and profile=social mobile AAC MP4 through sakugra_export', async () => {
    const exportRoot = join(TMP, 'export-social');
    mkdirSync(exportRoot, { recursive: true });
    const film = sampleFilm(4);
    const std = await callSakugraPluginTool('sakugra_export', {
      format: 'mp4', filmDoc: film, width: 128, height: 128, name: 'std-cut', receiptMode: 'standard',
    }, { exportRoot });
    const soc = await callSakugraPluginTool('sakugra_export', {
      format: 'mp4', filmDoc: film, width: 128, height: 128, name: 'soc-cut', receiptMode: 'social-safe', profile: 'social',
    }, { exportRoot });

    expect(Boolean(std.isError), std.content[0].text).toBe(false);
    expect(Boolean(soc.isError), soc.content[0].text).toBe(false);
    expect(soc.structured.receiptMode).toBe('social-safe');
    expect(soc.structured.profile).toBe('social');
    expect(soc.structured.rawFramesSha256).not.toBe(std.structured.rawFramesSha256);

    const mobilePath = soc.structured.mobilePath as string;
    expect(mobilePath).toBe(join(exportRoot, '_human', 'soc-cut.mobile.mp4'));
    expect(existsSync(mobilePath)).toBe(true);
    const receipt = JSON.parse(readFileSync(soc.structured.receiptPath as string, 'utf8')) as SakugraProvenanceReceipt;
    expect(receipt.assets).toHaveLength(2);
    const mainAsset = receipt.assets.find((a) => a.path === 'film/receipt_mode_test.mp4')!;
    const mobileAsset = receipt.assets.find((a) => a.path === 'film/receipt_mode_test.mobile.mp4')!;
    expect(soc.structured.sha256).toBe(mainAsset.sha256);
    expect(verifyProvenanceReceipt(receipt, {
      [mainAsset.path]: readFileSync(soc.structured.path as string),
      [mobileAsset.path]: readFileSync(mobilePath),
    })).toEqual([]);
  }, 60_000);
});
