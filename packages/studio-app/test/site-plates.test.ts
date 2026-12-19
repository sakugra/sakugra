import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { describe, expect, it } from 'vitest';
import { decodePng, sha256Hex } from '@sakugra/contracts';
import { serveStaticSiteFile } from '../site/buildSite.ts';
import { encodeFastPngDetailed } from '../src/site_plates/fastPng.ts';
import { renderF06CranePlate } from '../src/site_plates/f06Crane.ts';
import { renderW08SpherePlate } from '../src/site_plates/w08Sphere.ts';

const gradient = (w: number, h: number, alpha: boolean): Uint8Array => {
  const px = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    const x = i % w;
    const y = (i / w) | 0;
    px.set([(x * 7) & 255, (y * 5) & 255, (x * y) & 255, alpha ? (x + y) & 255 : 255], i * 4);
  }
  return px;
};

describe('site_plates fastPng', () => {
  it('round-trips truecolor RGB/RGBA and exact palettes losslessly and deterministically', () => {
    for (const alpha of [false, true]) {
      const px = gradient(61, 37, alpha);
      const a = encodeFastPngDetailed(61, 37, px);
      expect(a.mode).toBe(alpha ? 'rgba' : 'rgb');
      expect(decodePng(a.png).rgba).toEqual(px);
      expect(sha256Hex(encodeFastPngDetailed(61, 37, px).png)).toBe(sha256Hex(a.png));
    }
    // A single-ink drum: anti-aliased disc, alpha = coverage.
    const ink = new Uint8Array(128 * 128 * 4);
    for (let i = 0; i < 128 * 128; i++) {
      const r = Math.hypot((i % 128) - 64, ((i / 128) | 0) - 64);
      const a = Math.round(Math.max(0, Math.min(1, 40 - r)) * 255);
      if (a) ink.set([0x1d, 0x3b, 0x72, a], i * 4);
    }
    const p = encodeFastPngDetailed(128, 128, ink);
    expect(p.mode).toBe('palette');
    const back = decodePng(p.png).rgba;
    for (let i = 0; i < ink.length; i += 4) if (ink[i + 3]) expect(back.subarray(i, i + 4)).toEqual(ink.subarray(i, i + 4));
  });

  it('keeps the lossy palette at or above the PSNR floor', () => {
    const plate = renderW08SpherePlate(160, 120).composite;
    const r = encodeFastPngDetailed(160, 120, plate, { minPsnrDb: 42 });
    const back = decodePng(r.png).rgba;
    let se = 0;
    for (let i = 0; i < plate.length; i++) if (i % 4 !== 3) se += (plate[i] - back[i]) ** 2;
    const psnr = 10 * Math.log10((255 * 255 * plate.length * 0.75) / Math.max(se, 1e-9));
    expect(psnr).toBeGreaterThanOrEqual(42);
  });
});

describe('site_plates hero plates', () => {
  it('F06 bounding-box culling is byte-identical to the unculled reference', () => {
    const a = renderF06CranePlate(200, 150, { cull: false });
    const b = renderF06CranePlate(200, 150);
    for (const k of ['composite', 'vermilion', 'cobalt', 'key'] as const) expect(sha256Hex(b[k])).toBe(sha256Hex(a[k]));
  });

  it('separations are single-ink alpha layers', () => {
    const p = renderW08SpherePlate(120, 90);
    const inks = { vermilion: [0xff, 0x3f, 0x2e], cobalt: [0x1d, 0x3b, 0x72], key: [0x12, 0x10, 0x0e] } as const;
    for (const [k, rgb] of Object.entries(inks)) {
      const px = p[k as keyof typeof inks];
      let inked = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (!px[i + 3]) continue;
        inked++;
        expect([px[i], px[i + 1], px[i + 2]]).toEqual(rgb);
      }
      expect(inked).toBeGreaterThan(0);
    }
  });
});

describe('serveStaticSiteFile nested assets', () => {
  it('serves assets/** PNGs and rejects dot segments', async () => {
    const server = createServer((req, res) => {
      if (!serveStaticSiteFile(req, res, { mountPrefix: '' })) res.writeHead(404).end();
    });
    await new Promise<void>((done) => server.listen({ host: '127.0.0.1', port: 0 }, () => done()));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const ok = await fetch(`${base}/assets/plates/chrome-hero.png`);
      expect(ok.status).toBe(200);
      expect(ok.headers.get('content-type')).toBe('image/png');
      expect((await fetch(`${base}/assets/manifest.json`)).headers.get('content-type')).toMatch(/application\/json/);
      // cache-busting queries resolve to the same file
      for (const busted of ['/styles.css?v=6', '/scrollEngine.js?v=6', '/support.js?v=6', '/download.html']) expect((await fetch(`${base}${busted}`)).status).toBe(200);
      for (const bad of ['/assets/.hidden', '/assets//plates/x.png', '/assets/..%2fbuildSite.ts']) {
        expect((await fetch(`${base}${bad}`)).status).toBe(400);
      }
    } finally {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
