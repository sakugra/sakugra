/**
 * Official Sakugra Seal app icon (F03 Copperplate Dividers + vermilion crescent) on an ink-rimmed warm rag plate,
 * plus the Web App Manifest. Pure and deterministic (no `node:*`), so Vite, the browser and Node all share it.
 */
import { encodePng, renderSakugraDividersMarkRgba, renderSakugraDividersMarkSvg } from '@sakugra/contracts';

const MARK_PLATE = '<rect width="512" height="512" rx="112" fill="#f2ead9"/>';
const INKS = [[0xf2, 0xea, 0xd9], [0x12, 0x10, 0x0e], [0xff, 0x3f, 0x2e], [0x1d, 0x3b, 0x72]] as const;
const SEAL_SCALE = 0.86;

/** The seal scaled to 0.86 on a `#f2ead9` plate with a `#12100e` rim; `size` sets the outer width/height. */
export function renderSakugraSealSvg(size = 512): string {
  const mark = renderSakugraDividersMarkSvg({ size, theme: 'light', rounded: true });
  if (!mark.includes(MARK_PLATE)) throw new Error('renderSakugraSealSvg: dividers mark plate changed');
  return mark
    .replace(MARK_PLATE, `<rect x="8" y="8" width="496" height="496" rx="104" fill="#f2ead9" stroke="#12100e" stroke-width="16"/><g transform="translate(256 256) scale(${SEAL_SCALE}) translate(-256 -256)">`)
    .replace('</svg>', '</g></svg>');
}

/** `size` px PNG: the seal posterized to the 4 Copperplate inks inside a rounded rim plate, transparent outside the corners. */
export function renderSakugraSealPng(size: 32 | 48 | 64 | 128 | 256 | 512 | number = 256): Uint8Array {
  const inner = Math.round(size * SEAL_SCALE);
  const off = Math.floor((size - inner) / 2);
  const mark = renderSakugraDividersMarkRgba(inner);
  const rx = Math.round(size * 0.2);
  const stroke = Math.max(1, Math.round(size * 0.03));
  const out = new Uint8Array(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      // signed distance (px) from the pixel centre to the rounded-rect edge, negative inside
      const qx = Math.abs(x + 0.5 - size / 2) - (size / 2 - rx);
      const qy = Math.abs(y + 0.5 - size / 2) - (size / 2 - rx);
      const d = Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rx;
      const a = Math.round(255 * Math.min(1, Math.max(0, 0.5 - d)));
      if (a === 0) continue;
      let c: readonly number[] = d > -stroke ? INKS[1] : INKS[0];
      const mx = x - off;
      const my = y - off;
      if (d <= -stroke && mx >= 0 && my >= 0 && mx < inner && my < inner) {
        const m = (my * inner + mx) * 4;
        let bd = Infinity;
        for (const k of INKS) {
          const dist = (mark[m] - k[0]) ** 2 + (mark[m + 1] - k[1]) ** 2 + (mark[m + 2] - k[2]) ** 2;
          if (dist < bd) [bd, c] = [dist, k];
        }
      }
      const o = (y * size + x) * 4;
      [out[o], out[o + 1], out[o + 2], out[o + 3]] = [c[0], c[1], c[2], a];
    }
  }
  return encodePng(size, size, out);
}

export function renderSakugraWebManifestJson(): string {
  const icon = (src: string, sizes: string, type: string): Record<string, string> => ({ src, sizes, type, purpose: 'any' });
  return `${JSON.stringify(
    {
      id: '/?desktop=1',
      name: 'Sakugra Atelier',
      short_name: 'Sakugra',
      description: 'Zero-AI deterministic animation, sprite, mocap and 60fps cinema atelier.',
      start_url: '/?desktop=1',
      scope: '/',
      display: 'standalone',
      background_color: '#0E0D0B',
      theme_color: '#141311',
      icons: [icon('/icon-256.png', '256x256', 'image/png'), icon('/icon-512.png', '512x512', 'image/png'), icon('/icon.svg', 'any', 'image/svg+xml')],
    },
    null,
    2,
  )}\n`;
}

/** File names every app build and the loopback server provide. */
export const SAKUGRA_WEB_ASSETS = ['icon.svg', 'icon-256.png', 'icon-512.png', 'manifest.webmanifest'] as const;
const WEB_TYPES: Record<string, string> = { svg: 'image/svg+xml', png: 'image/png', webmanifest: 'application/manifest+json; charset=utf-8' };
const webCache = new Map<string, { type: string; body: string | Uint8Array }>();

/** Bytes + MIME for one of SAKUGRA_WEB_ASSETS (rendered once, then cached), or null for any other name. */
export function sakugraWebAsset(name: string): { type: string; body: string | Uint8Array } | null {
  if (!(SAKUGRA_WEB_ASSETS as readonly string[]).includes(name)) return null;
  let hit = webCache.get(name);
  if (!hit) {
    const body = name === 'icon.svg' ? renderSakugraSealSvg() : name === 'manifest.webmanifest' ? renderSakugraWebManifestJson() : renderSakugraSealPng(Number(name.slice(5, -4)));
    hit = { type: WEB_TYPES[name.slice(name.lastIndexOf('.') + 1)], body };
    webCache.set(name, hit);
  }
  return hit;
}
