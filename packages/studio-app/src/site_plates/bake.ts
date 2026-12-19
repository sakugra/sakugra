/**
 * Bake the flagship site's deterministic raster assets into `packages/studio-app/site/assets/`:
 *   plates/{f06-crane,w08-sphere}[-vermilion|-cobalt|-key].png  1440x1080 (2x retina) hero plates + ink-drum separations
 *   brand/f03-seal-{128,64}.png                                   F03 Dividers favicon / seal (logo only)
 *   showcases/<code>-<id>.png                                      Group E (featured) at 640x480, A01..D20 + F26..F33 at 480x360
 *   manifest.json                                                  sha256 + bytes + ai_generated_pixels: 0
 *
 * Every file is written to a sibling temp dir and renamed into place, then stale files are pruned, so a
 * parallel reader of `site/assets/**` never sees a missing or half-written asset during a bake.
 *
 * node packages/studio-app/src/site_plates/bake.ts [--bench] [--webp] [--telemetry <file.jsonl>]
 *   --bench      also time F06 unculled vs culled and every showcase at 320x240 / 480x360 / 640x480
 *   --webp       measure headless Chromium WebP q=0.88 bytes for comparison (PNGs are still what ships)
 *   --telemetry  append the Phase 2 asset-bake JSONL records to that file
 */
import { appendFileSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng, renderSakugraDividersMarkRgba, sha256Hex } from '@sakugra/contracts';
import { ALL_SHOWCASES } from '../showcases/index.ts';
import {
  renderChromeHeroPlate,
  renderChromeSealRgba,
  renderOgCardPlate,
  renderProof3dScenePlate,
  renderProofMidnightCutPlate,
  renderProofRigAudioPlate,
  renderProofVfxGraphPlate,
} from './chromePlates.ts';
import { encodeFastPngDetailed } from './fastPng.ts';
import { renderF06CranePlate } from './f06Crane.ts';
import type { PressedPlate } from './ink.ts';
import { renderW08SpherePlate } from './w08Sphere.ts';

export const SITE_ASSETS_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../site/assets');
const MIN_PSNR_DB = 42;
const PLATE_W = 1440; // 2x retina for the 720px desktop stage
const PLATE_H = 1080;
const showcaseSize = (code: string): [number, number] => (code.startsWith('E') ? [640, 480] : [480, 360]);

type WebpSizer = (w: number, h: number, rgba: Uint8Array) => Promise<number>;

/** Headless Chromium canvas -> WebP q=0.88 byte count (measurement only, never shipped). */
async function openWebpSizer(): Promise<{ size: WebpSizer; close: () => Promise<void> } | null> {
  const { resolveBrowserLaunch } = await import('@sakugra/contracts/node-host');
  const launch = resolveBrowserLaunch();
  if (!launch) return null;
  const { chromium } = await import('playwright-core');
  const browser = await chromium.launch({
    executablePath: launch.executablePath,
    channel: launch.channel,
    args: [...launch.extraArgs, '--no-first-run', '--disable-extensions'],
    headless: true,
    env: { ...process.env, ...(process.platform === 'linux' ? { TMPDIR: '/tmp' } : {}) },
  });
  const page = await browser.newPage();
  const size: WebpSizer = (w, h, rgba) =>
    page.evaluate(
      ({ w, h, b64 }) => {
        const bin = atob(b64);
        const px = new Uint8ClampedArray(bin.length);
        for (let i = 0; i < bin.length; i++) px[i] = bin.charCodeAt(i);
        const c = document.createElement('canvas');
        c.width = w;
        c.height = h;
        c.getContext('2d')!.putImageData(new ImageData(px, w, h), 0, 0);
        const url = c.toDataURL('image/webp', 0.88);
        if (!url.startsWith('data:image/webp')) throw new Error('browser has no WebP encoder');
        return Math.floor((url.length - url.indexOf(',') - 1) * 0.75) - (url.endsWith('==') ? 2 : url.endsWith('=') ? 1 : 0);
      },
      { w, h, b64: Buffer.from(rgba).toString('base64') },
    );
  return { size, close: () => browser.close() };
}

export interface AssetRecord {
  path: string;
  width: number;
  height: number;
  bytes: number;
  sha256: string;
  ai_generated_pixels: 0;
}

interface EncodeStat {
  path: string;
  renderMs?: number;
  encodeMs: number;
  contractsPngBytes: number;
  fastPngBytes: number;
  mode: string;
  psnrDb: number | 'lossless';
  webpQ88Bytes?: number;
}

const ms = (t0: number): number => Math.round((performance.now() - t0) * 10) / 10;

export async function bakeSiteAssets(opts: { outDir?: string; bench?: boolean; webp?: boolean } = {}) {
  const outDir = resolve(opts.outDir ?? SITE_ASSETS_DIR);
  // Temp files live beside (not inside) outDir on the same filesystem, so renameSync is an atomic replace.
  const tmpDir = join(dirname(outDir), `.assets-bake-${process.pid}`);
  mkdirSync(tmpDir, { recursive: true });
  const written = new Set<string>();
  const put = (rel: string, data: Uint8Array | string): void => {
    const tmp = join(tmpDir, rel.split('/').join('__'));
    writeFileSync(tmp, data);
    const file = join(outDir, rel);
    mkdirSync(dirname(file), { recursive: true });
    renameSync(tmp, file);
    written.add(rel);
  };
  const webp = opts.webp ? await openWebpSizer() : null;
  if (opts.webp && !webp) console.warn('bake: no Chromium found, skipping WebP comparison');
  const stats: EncodeStat[] = [];

  const write = async (rel: string, w: number, h: number, rgba: Uint8Array, renderMs?: number): Promise<AssetRecord> => {
    const t0 = performance.now();
    const r = encodeFastPngDetailed(w, h, rgba, { minPsnrDb: MIN_PSNR_DB });
    const encodeMs = ms(t0);
    put(rel, r.png);
    stats.push({
      path: rel,
      renderMs,
      encodeMs,
      contractsPngBytes: encodePng(w, h, rgba).length,
      fastPngBytes: r.png.length,
      mode: r.mode,
      psnrDb: Number.isFinite(r.psnrDb) ? Math.round(r.psnrDb * 10) / 10 : 'lossless',
      webpQ88Bytes: webp ? await webp.size(w, h, rgba) : undefined,
    });
    return { path: rel, width: w, height: h, bytes: r.png.length, sha256: sha256Hex(r.png), ai_generated_pixels: 0 };
  };

  try {
    // Y2K Liquid-Chrome Maximalism hero + versatility proof plates (all 100% deterministic, 0 AI pixels).
    const plates: (AssetRecord & { plate: string; drum: string })[] = [];
    const writePlate = async (code: string, slug: string, w: number, h: number, render: () => Uint8Array): Promise<number> => {
      const t0 = performance.now();
      const rgba = render();
      const renderMs = ms(t0);
      plates.push({ plate: code, drum: 'composite', ...(await write(`plates/${slug}.png`, w, h, rgba, renderMs)) });
      return renderMs;
    };
    const f06Ms = await writePlate('HERO', 'chrome-hero', 1080, 720, () => renderChromeHeroPlate(1080, 720));
    const w08Ms = await writePlate('P3D', 'proof-3d-scene', 880, 550, () => renderProof3dScenePlate(880, 550));
    await writePlate('PVFX', 'proof-vfx-graph', 880, 550, () => renderProofVfxGraphPlate(880, 550));
    await writePlate('PCUT', 'proof-midnight-cut', 880, 550, () => renderProofMidnightCutPlate(880, 550));
    await writePlate('PRIG', 'proof-rig-audio', 880, 550, () => renderProofRigAudioPlate(880, 550));
    await writePlate('OG', 'og-card', 1200, 630, () => renderOgCardPlate(1200, 630));

    // Brand emblem seals: new Liquid-Chrome seal + compact legacy favicon fallback.
    const brand: AssetRecord[] = [];
    for (const s of [128, 64]) brand.push(await write(`brand/chrome-seal-${s}.png`, s, s, renderChromeSealRgba(s)));
    brand.push(await write('brand/f03-seal-64.png', 64, 64, renderSakugraDividersMarkRgba(64)));

    // Compact curated optical/shader proof set (6 versatility demos at crisp 400x300 for fast mobile loads).
    const CURATED_CODES = new Set(['F26', 'C11', 'D16', 'F29', 'C15', 'E25']);
    const order = ALL_SHOWCASES.filter((s) => CURATED_CODES.has(s.code));
    const showcases: (AssetRecord & { code: string; id: string; title: string; group: string })[] = [];
    for (const s of order) {
      const [w, h] = [400, 300];
      const t0 = performance.now();
      const rgba = s.render(w, h);
      const rec = await write(`showcases/${s.code.toLowerCase()}-${s.id}.png`, w, h, rgba, ms(t0));
      showcases.push({ code: s.code, id: s.id, title: s.title, group: s.code[0], ...rec });
    }

    const all = [...plates, ...brand, ...showcases];
    const manifest = {
      generator: 'packages/studio-app/src/site_plates/bake.ts',
      ai_generated_pixels: 0,
      total_bytes: all.reduce((a, r) => a + r.bytes, 0),
      plates,
      brand,
      showcases,
    };
    put('manifest.json', JSON.stringify(manifest, null, 2) + '\n');
    // Only now drop files this bake no longer produces (stale assets would otherwise ship unlisted).
    for (const rel of readdirSync(outDir, { recursive: true }) as string[]) {
      const file = join(outDir, rel);
      if (!written.has(rel.split('\\').join('/')) && statSync(file).isFile()) unlinkSync(file);
    }

    let bench: Record<string, unknown> | undefined;
    if (opts.bench) {
      let t0 = performance.now();
      const ref = renderF06CranePlate(PLATE_W, PLATE_H, { cull: false });
      const unculledMs = ms(t0);
      t0 = performance.now();
      const culled = renderF06CranePlate(PLATE_W, PLATE_H);
      const culledMs = ms(t0);
      const identical = (['composite', 'vermilion', 'cobalt', 'key'] as const).every((k) => sha256Hex(ref[k]) === sha256Hex(culled[k]));
      const resolutions: Record<string, Record<string, { renderMs: number; fastPngBytes: number; webpQ88Bytes?: number }>> = {};
      for (const [w, h] of [[320, 240], [480, 360], [640, 480]]) {
        const row: (typeof resolutions)[string] = {};
        for (const s of order) {
          const t1 = performance.now();
          const rgba = s.render(w, h);
          const renderMs = ms(t1);
          row[s.code] = { renderMs, fastPngBytes: encodeFastPngDetailed(w, h, rgba, { minPsnrDb: MIN_PSNR_DB }).png.length, webpQ88Bytes: webp ? await webp.size(w, h, rgba) : undefined };
        }
        resolutions[`${w}x${h}`] = row;
      }
      bench = { f06Culling: { unculledMs, culledMs, speedup: Math.round((unculledMs / culledMs) * 100) / 100, identicalOutput: identical }, resolutions };
    }
    return { outDir, manifest, stats, plateRenderMs: { F06: f06Ms, W08: w08Ms }, bench };
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    await webp?.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const telemetry = args.includes('--telemetry') ? args[args.indexOf('--telemetry') + 1] : undefined;
  const r = await bakeSiteAssets({ bench: args.includes('--bench'), webp: args.includes('--webp') });
  const { buildSakugraSite } = await import('../../site/buildSite.ts');
  const tmpOut = join(tmpdir(), `sakugra-site-bake-${process.pid}`);
  const site = buildSakugraSite({ outDir: tmpOut });
  rmSync(tmpOut, { recursive: true, force: true });
  const sum = (k: 'contractsPngBytes' | 'fastPngBytes' | 'webpQ88Bytes') => r.stats.reduce((a, s) => a + (s[k] ?? 0), 0);
  const totals = {
    assets: r.stats.length,
    contractsPngBytes: sum('contractsPngBytes'),
    fastPngBytes: sum('fastPngBytes'),
    webpQ88Bytes: r.stats[0]?.webpQ88Bytes === undefined ? undefined : sum('webpQ88Bytes'),
    fastVsContractsRatio: Math.round((sum('contractsPngBytes') / sum('fastPngBytes')) * 100) / 100,
  };
  console.log(JSON.stringify({ totals, plateRenderMs: r.plateRenderMs, budget: site.budget, bench: r.bench?.f06Culling }, null, 2));
  if (telemetry) {
    const ts = new Date().toISOString();
    const base = { ts, phase: 'phase2-asset-bake', encoder: 'site_plates/fastPng.ts (node:zlib deflate L9, adaptive filters 0..4, palette/tRNS, median-cut >=42dB)', minPsnrDb: MIN_PSNR_DB };
    const lines = [
      { ...base, kind: 'hero-plates', size: `${PLATE_W}x${PLATE_H}`, renderMs: r.plateRenderMs, f06Culling: r.bench?.f06Culling, assets: r.stats.filter((s) => !s.path.startsWith('showcases/')) },
      { ...base, kind: 'showcases', size: { E: showcaseSize('E').join('x'), ABCD: showcaseSize('A').join('x') }, assets: r.stats.filter((s) => s.path.startsWith('showcases/')) },
      ...(r.bench ? [{ ...base, kind: 'showcase-resolution-benchmark', resolutions: r.bench.resolutions }] : []),
      { ...base, kind: 'asset-budget', totals, site: site.budget, manifestTotalBytes: r.manifest.total_bytes },
    ];
    appendFileSync(resolve(telemetry), lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
  }
}
