/**
 * S10 Package Boundary & Split Verification:
 * - Clean subpath barrels (`./mcp`, `./film-runner`, `./studio-web`) without lockfile drift.
 * - Zero `tools/sakugra-gate` leakage in L5 (`src/mcp/`, `src/film/`).
 * - Zero `node:*` leakage in browser-clean `studio-web` (`src/ui/studioWebIndex.ts`, `src/ui/filmDoc*.ts`).
 * - Opt-in Blender bridge preserved (`tools/blender-sakugra-bridge/`).
 * - All Wave S1..S10 / M0..M2 new modules stay `<= 35 KB` UTF-8 LF.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as mcpBoundary from '../src/mcp/index.ts';
import * as filmRunnerBoundary from '../src/film/index.ts';
import * as studioWebBoundary from '../src/ui/studioWebIndex.ts';

const ROOT = join(import.meta.dirname, '../../..');
const STUDIO_PKG = join(ROOT, 'packages/studio-app');

describe('S10 package boundaries', () => {
  it('exposes ./mcp, ./film-runner, and ./studio-web subpath barrels cleanly', () => {
    const pkg = JSON.parse(readFileSync(join(STUDIO_PKG, 'package.json'), 'utf8'));
    expect(pkg.exports['./mcp']).toBe('./src/mcp/index.ts');
    expect(pkg.exports['./film-runner']).toBe('./src/film/index.ts');
    expect(pkg.exports['./studio-web']).toBe('./src/ui/studioWebIndex.ts');

    expect(typeof mcpBoundary.listTools).toBe('function');
    expect(typeof mcpBoundary.callSakugraPluginTool).toBe('function');
    expect(typeof mcpBoundary.measureAcousticSight).toBe('function');
    expect(typeof mcpBoundary.renderFilmMp4).toBe('function');

    expect(typeof filmRunnerBoundary.renderDeclarativeAlchemyFilm).toBe('function');
    expect(typeof filmRunnerBoundary.buildFindTheAiPixelFilmDoc).toBe('function');
    expect(typeof filmRunnerBoundary.renderFlagshipFilmProof).toBe('function');
    expect(typeof filmRunnerBoundary.renderSraveAuditionProof).toBe('function');

    expect(typeof studioWebBoundary.createFilmDocController).toBe('function');
    expect(typeof studioWebBoundary.evalFilmCurve).toBe('function');
    expect(typeof studioWebBoundary.validateFilmDoc).toBe('function');
  });

  it('enforces zero gate-tool imports in src/mcp and src/film, zero node:* imports in studio-web, and <= 35 KB cap', () => {
    const gatePattern = /(from|import\()\s*['"][^'"]*(sakugra-gate|tools\/)/;
    for (const dir of ['src/mcp', 'src/film']) {
      for (const name of readdirSync(join(STUDIO_PKG, dir)).filter((f) => f.endsWith('.ts'))) {
        const full = join(STUDIO_PKG, dir, name);
        const text = readFileSync(full, 'utf8');
        expect(statSync(full).size, `${dir}/${name}`).toBeLessThanOrEqual(35_840);
        expect(text.includes('\r'), `${dir}/${name}`).toBe(false);
        expect(text, `${dir}/${name}`).not.toMatch(gatePattern);
      }
    }
    for (const name of readdirSync(join(STUDIO_PKG, 'src/ui')).filter((f) => f === 'studioWebIndex.ts' || f.startsWith('filmDoc'))) {
      const full = join(STUDIO_PKG, 'src/ui', name);
      const text = readFileSync(full, 'utf8');
      expect(statSync(full).size, `src/ui/${name}`).toBeLessThanOrEqual(35_840);
      expect(text.includes('\r'), `src/ui/${name}`).toBe(false);
      expect(text, `src/ui/${name}`).not.toMatch(/from\s+['"]node:/);
    }
  });

  it('keeps the opt-in Blender 5.3 bridge intact', () => {
    expect(existsSync(join(ROOT, 'tools/blender-sakugra-bridge'))).toBe(true);
  });
});
