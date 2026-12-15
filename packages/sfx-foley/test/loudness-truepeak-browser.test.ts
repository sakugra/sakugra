import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Hex, type FoleyCueSpec } from '@sakugra/contracts';
import { describe, expect, it } from 'vitest';
import { createWallStreetLightspeedCinemaDoc } from '../../cinema-gpu/src/presets.ts';
import {
  encodeStereoWav16AtRate,
  masterCueList,
  measureIntegratedLufs,
  measureTruePeakDbTp,
  synthesizeFoleyCueWithBank,
  truePeakLimit,
} from '../src/browser.ts';
import { loadFoleyStemBank, renderAndMasterCinemaAudio, synthesizeFoleyCueMono } from '../src/index.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const PACKAGES = resolve(HERE, '..', '..');
const SR = 48000;
const HAS_FFMPEG = spawnSync('ffmpeg', ['-version']).status === 0;

/** ffmpeg's EBU R128 summary (integrated loudness, true peak) of a WAV; the reference meter. */
function ffmpegR128(wav: Uint8Array): { I: number; TP: number } {
  const dir = mkdtempSync(join(tmpdir(), 'sfx-r128-'));
  try {
    const file = join(dir, 'a.wav');
    writeFileSync(file, wav);
    const r = spawnSync('ffmpeg', ['-hide_banner', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 64 << 20 });
    expect(r.status).toBe(0);
    const summary = r.stderr.split('Summary:').pop() ?? '';
    const I = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
    const TP = Number(/True peak:\s+Peak:\s+(-?[\d.]+) dBFS/.exec(summary)?.[1]);
    expect(Number.isFinite(I) && Number.isFinite(TP)).toBe(true);
    return { I, TP };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** fs/4 cosine at 45deg: samples sit at amp/sqrt2, the true peak (amp) falls exactly between samples. */
function fsQuarterCosine(n: number, amp: number, phase = Math.PI / 4): Float32Array {
  return Float32Array.from({ length: n }, (_, i) => amp * Math.cos((Math.PI * i) / 2 + phase));
}

const PLUS_3_DBTP = 10 ** (3 / 20);

/** Quiet 220 Hz bed with 10 ms +3 dBTP fs/4 bursts every 250 ms: forces the limiter to work on every burst. */
function burstTorture(sec: number): { left: Float32Array; right: Float32Array } {
  const n = sec * SR;
  const burst = fsQuarterCosine(n, PLUS_3_DBTP);
  const mk = (sign: number): Float32Array =>
    Float32Array.from({ length: n }, (_, i) => 0.03 * Math.sin((2 * Math.PI * 220 * i) / SR) + (i % (SR / 4) < SR / 100 ? sign * burst[i] : 0));
  return { left: mk(1), right: mk(-1) };
}

function expectDelivered(left: Float32Array, right: Float32Array, wav: Uint8Array, targetLufs: number): void {
  expect(Math.abs(measureIntegratedLufs(left, right) - targetLufs)).toBeLessThanOrEqual(0.05);
  expect(measureTruePeakDbTp(left, right)).toBeLessThanOrEqual(-1.0);
  if (!HAS_FFMPEG) return;
  const ref = ffmpegR128(wav);
  expect(Math.abs(ref.I - targetLufs)).toBeLessThanOrEqual(0.15);
  expect(ref.TP).toBeLessThanOrEqual(-1.0);
}

describe('@sakugra/sfx-foley BS.1770-4 meters and true-peak limiter vs ffmpeg ebur128', () => {
  it.skipIf(!HAS_FFMPEG)('meters a +3 dBTP fs/4 45deg cosine like ffmpeg (sample peak is 0 dBFS)', () => {
    const n = 2 * SR;
    const x = fsQuarterCosine(n, PLUS_3_DBTP);
    const y = fsQuarterCosine(n, PLUS_3_DBTP, -Math.PI / 4);
    // 10 ms raised-cosine edges: the steady tone's true peak is exactly +3.01 dBTP.
    const fade = (a: Float32Array): Float32Array => a.map((v, i) => v * (0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, i / 480, (n - 1 - i) / 480))));
    const xf = fade(x);
    const yf = fade(y);
    const tp = measureTruePeakDbTp(xf, yf);
    expect(tp).toBeGreaterThanOrEqual(2.95);
    expect(tp).toBeLessThanOrEqual(3.05);
    const ref = ffmpegR128(encodeStereoWav16AtRate(xf, yf));
    expect(Math.abs(ref.TP - tp)).toBeLessThanOrEqual(0.1);
    expect(Math.abs(ref.I - measureIntegratedLufs(xf, yf))).toBeLessThanOrEqual(0.15);
    // Hard start/stop rings higher (~+3.9 dBTP); both meters must still agree.
    const hard = measureTruePeakDbTp(x, y);
    expect(hard).toBeGreaterThan(3.5);
    expect(Math.abs(ffmpegR128(encodeStereoWav16AtRate(x, y)).TP - hard)).toBeLessThanOrEqual(0.1);
  });

  it('limits a full-scale +3 dBTP torture tone to <= -1.0 dBTP', () => {
    const x = fsQuarterCosine(2 * SR, PLUS_3_DBTP);
    const out = truePeakLimit(x, x.map((v) => -v), -1.0);
    expect(measureTruePeakDbTp(out.left, out.right)).toBeLessThanOrEqual(-1.0);
    if (HAS_FFMPEG) expect(ffmpegR128(encodeStereoWav16AtRate(out.left, out.right)).TP).toBeLessThanOrEqual(-1.0);
  });

  it('masters burst torture to -14 LUFS / <= -1.0 dBTP', () => {
    const m = masterCueList({ cues: [], durationSec: 4, musicBed: burstTorture(4) });
    expectDelivered(m.left, m.right, m.wavBytes, -14);
  });

  it('masters full foley + music mixes (legacy renderAndMasterCinemaAudio and browser masterCueList)', () => {
    const doc = createWallStreetLightspeedCinemaDoc({ durationSec: 6.0 });
    const legacy = renderAndMasterCinemaAudio(doc);
    expectDelivered(legacy.left, legacy.right, legacy.wavBytes, -14);

    const browserMix = masterCueList({
      cues: doc.foleyCues,
      durationSec: 6,
      timeWarp: doc.timeWarp,
      acousticSpace: doc.acousticSpace,
      musicBed: burstTorture(6),
      targetLufs: -16,
      stemBank: loadFoleyStemBank(),
    });
    expectDelivered(browserMix.left, browserMix.right, browserMix.wavBytes, -16);

    const foleyOnly = masterCueList({ cues: doc.foleyCues, durationSec: 6, timeWarp: doc.timeWarp, stemBank: loadFoleyStemBank() });
    expectDelivered(foleyOnly.left, foleyOnly.right, foleyOnly.wavBytes, -14);
  });

  it('leaves a missing musicBed as silence instead of substituting the breakcore bed', () => {
    const m = masterCueList({ cues: [], durationSec: 1 });
    expect(m.left.every((v) => v === 0) && m.right.every((v) => v === 0)).toBe(true);
    expect(m.integratedLufs).toBe(-70);
  });
});

/** Every file reachable from `entry` through static/dynamic imports, resolving `@sakugra/*` workspace exports. */
function importGraph(entry: string): { files: string[]; external: string[] } {
  const seen = new Set<string>();
  const external: string[] = [];
  const stack = [entry];
  while (stack.length > 0) {
    const file = stack.pop()!;
    if (seen.has(file)) continue;
    seen.add(file);
    // `import x from 'a'`, `export * from 'a'`, `import 'a'`, `import('a')`, `require('a')`
    const specs = [...readFileSync(file, 'utf8').matchAll(/(?:\bfrom|\bimport|\bimport\s*\(|\brequire\s*\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    for (const spec of specs) {
      if (spec.startsWith('.')) {
        stack.push(resolve(dirname(file), spec));
        continue;
      }
      const m = /^@sakugra\/([^/]+)(\/.*)?$/.exec(spec);
      if (!m) {
        external.push(`${file} -> ${spec}`);
        continue;
      }
      const pkgDir = join(PACKAGES, m[1]);
      const exportsMap = JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).exports as Record<string, string>;
      const target = exportsMap[m[2] ? `.${m[2]}` : '.'];
      expect(target, spec).toBeTruthy();
      stack.push(join(pkgDir, target));
    }
  }
  return { files: [...seen], external };
}

describe('@sakugra/sfx-foley/browser: zero Node imports and deterministic synthesis', () => {
  it('has 0 "node:" occurrences (code or comments) anywhere in the src/browser.ts import graph', () => {
    const graph = importGraph(join(HERE, '..', 'src', 'browser.ts'));
    expect(graph.files.every((f) => existsSync(f))).toBe(true);
    expect(graph.files.some((f) => f.endsWith(join('contracts', 'src', 'detMath.ts')))).toBe(true);
    expect(graph.external).toEqual([]);
    const offenders = graph.files.filter((f) => readFileSync(f, 'utf8').includes('node:'));
    expect(offenders).toEqual([]);
    const pkg = JSON.parse(readFileSync(join(HERE, '..', 'package.json'), 'utf8'));
    expect(pkg.exports['./browser']).toBe('./src/browser.ts');
    // Negative control: the Node entry does reach the stem loader's Node imports.
    expect(importGraph(join(HERE, '..', 'src', 'index.ts')).files.some((f) => readFileSync(f, 'utf8').includes('node:'))).toBe(true);
  });

  it('uses no engine-defined Math transcendentals in browser sfx-foley modules', () => {
    const own = importGraph(join(HERE, '..', 'src', 'browser.ts')).files.filter((f) => f.startsWith(join(HERE, '..', 'src')));
    expect(own.length).toBe(5);
    expect(own.some((f) => f.endsWith('musicality.ts'))).toBe(true);
    for (const f of own) expect(readFileSync(f, 'utf8'), f).not.toMatch(/Math\.(sin|cos|tan|asin|acos|atan2?|exp|expm1|log\w*|pow|tanh|sinh|cosh|hypot|cbrt)\(/);
  });

  it('browser synthesis is bit-identical to the Node stem path and across runs', () => {
    const bank = loadFoleyStemBank();
    const cue: FoleyCueSpec = { id: 'g', kind: 'glass_shatter_heavy', startSec: 0, gainDb: 0, pan: 0 };
    for (const rr of [0, 3]) {
      const a = synthesizeFoleyCueWithBank(cue, rr, { stemBank: bank }).samples;
      const b = synthesizeFoleyCueMono(cue, rr).samples;
      expect(sha256Hex(new Uint8Array(a.buffer))).toBe(sha256Hex(new Uint8Array(b.buffer)));
    }
    const cues: FoleyCueSpec[] = [
      { id: 'a', kind: 'rock_dynamite_blast', startSec: 0.1, gainDb: -3, pan: -0.4 },
      { id: 'b', kind: 'sub_braam_drop', startSec: 0.6, gainDb: -6, pan: 0.3, space: 'vast_sanctuary' },
    ];
    const run = () => sha256Hex(masterCueList({ cues, durationSec: 2, stemBank: bank }).wavBytes);
    expect(run()).toBe(run());
    // No stem bank still renders the physical layers.
    expect(masterCueList({ cues, durationSec: 2 }).integratedLufs).toBeGreaterThan(-15);
  });
});
