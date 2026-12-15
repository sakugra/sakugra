/**
 * Flagship `sakugra.com` static site builder, validator & local HTTP file helper (`buildSite.ts`).
 *
 * Copies `packages/studio-app/site/{index.html,legal.html,download.html,styles.css,scrollEngine.js,scrollGpu.js,support.js,mark.svg}` plus the baked
 * `assets/**` (deterministic PNG plates + showcases, see `src/site_plates/bake.ts`) into `outDir`
 * (default `packages/studio-app/out/site`), enforces the Zero-AI / Zero-CDN rules and the text,
 * first-viewport and total byte budgets, verifies every asset against `assets/manifest.json`, writes a
 * deterministic SHA-256 `site_manifest.json`, and exports `serveStaticSiteFile` for `server.ts` and E2E tests.
 * Only that allowlist is copied: the Pages Function in `site/functions/` never enters the
 * static bundle or its byte budgets.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { dirname, extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SAKUGRA_ICON_BODIES, type SakugraIconId, sha256Hex } from '@sakugra/contracts';

export const SITE_SOURCE_DIR = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_SITE_OUT_DIR = resolve(SITE_SOURCE_DIR, '../out/site');
export const SITE_ASSET_FILES = ['index.html', 'legal.html', 'download.html', 'styles.css', 'act2RigHost.js', 'scrollEngine.js', 'scrollGpu.js', 'support.js', 'mark.svg'] as const;
export const SITE_OPTIONAL_ASSET_FILES = ['act2RigData.js'] as const;
/** Every `./*.css` / `./*.js` reference in the HTML must carry `?v=<this>`: the CDN keeps CSS/JS for hours. */
export const SITE_CACHE_VERSION = 19;
/** Progressive WebGL2 live-ink overlay: optional, so it stays out of the first-view budget and under this raw-byte cap. */
export const SITE_GPU_MAX_BYTES = 12_000;
const PATREON_LINK_RE = /^https:\/\/(?:www\.)?patreon\.com\/[A-Za-z0-9_/-]+$/;
const DOWNLOAD_BASE_RE = /^(?:https:\/\/[A-Za-z0-9.-]+)?\/[A-Za-z0-9._~/-]*\/$/;

/**
 * Deploy-time overrides, all optional (unset = shipped HTML byte-identical): `SAKUGRA_PATREON_URL`
 * (the single `data-support-link` Patreon link) and `SAKUGRA_DOWNLOAD_BASE` (a mirror for the public `SHA256SUMS.txt` instead of same-origin `/downloads/`).
 */
export function applySiteEnv(name: string, text: string, env: NodeJS.ProcessEnv = process.env): string {
  if (!name.endsWith('.html')) return text;
  const pick = (key: string, re: RegExp): string | null => {
    const v = env[key];
    if (v === undefined || v === '') return null;
    if (!re.test(v)) throw new Error(`${key} must match ${re}`);
    return v;
  };
  let out = text;
  const patreon = pick('SAKUGRA_PATREON_URL', PATREON_LINK_RE);
  if (patreon) out = out.replace(/(href=")[^"]*("[^>]*data-support-link)/g, (_m, head: string, tail: string) => head + patreon + tail);
  const base = pick('SAKUGRA_DOWNLOAD_BASE', DOWNLOAD_BASE_RE);
  if (base) out = out.replace(/(href="|data-base=")\/downloads\//g, (_m, head: string) => head + base);
  return out;
}
/** HTML + CSS + JS stay tight; baked rasters get their own allowance. */
export const SITE_MAX_TEXT_BYTES = 250 * 1024;
export const SITE_MAX_TOTAL_BYTES = 4 * 1024 * 1024;
/** First viewport: index.html + styles.css + scrollEngine.js + the nav mark.svg + the three stacked F06 ink-drum layers and the seal (not the 1440x1080 composite). */
export const SITE_FIRST_VIEW_MAX_BYTES = 450 * 1024;
export const SITE_FIRST_VIEW_FILES = [
  'index.html',
  'styles.css',
  'scrollEngine.js',
  'mark.svg',
  'assets/plates/f06-crane-vermilion.png',
  'assets/plates/f06-crane-cobalt.png',
  'assets/plates/f06-crane-key.png',
  'assets/brand/f03-seal-64.png',
] as const;

export interface BuiltSiteSummary {
  outDir: string;
  totalBytes: number;
  budget: { textBytes: number; assetBytes: number; firstViewBytes: number; totalBytes: number; limits: { text: number; firstView: number; total: number } };
  files: Record<string, { bytes: number; sha256: string }>;
}

const SITE_MIME: Readonly<Record<string, string>> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
};

const PNG_SIG = [137, 80, 78, 71, 13, 10, 26, 10];

/** Copy + verify `assets/**`: only PNGs listed in manifest.json with matching bytes/sha256 and zero AI pixels. */
function copySiteAssets(outDir: string, files: BuiltSiteSummary['files']): number {
  const srcDir = join(SITE_SOURCE_DIR, 'assets');
  const manifestPath = join(srcDir, 'manifest.json');
  if (!existsSync(manifestPath)) throw new Error(`Missing ${manifestPath}; run src/site_plates/bake.ts`);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
    ai_generated_pixels: number;
    [group: string]: unknown;
  };
  if (manifest.ai_generated_pixels !== 0) throw new Error('assets/manifest.json must declare ai_generated_pixels: 0');
  const listed = new Map<string, { bytes: number; sha256: string; ai_generated_pixels: number }>();
  for (const v of Object.values(manifest)) {
    if (!Array.isArray(v)) continue;
    for (const r of v as { path: string; bytes: number; sha256: string; ai_generated_pixels: number }[]) listed.set(r.path, r);
  }
  let bytesTotal = 0;
  const seen = new Set<string>();
  for (const rel of (readdirSync(srcDir, { recursive: true }) as string[]).map((p) => p.split('\\').join('/')).sort()) {
    const src = join(srcDir, rel);
    if (!statSync(src).isFile()) continue;
    const bytes = new Uint8Array(readFileSync(src));
    if (rel !== 'manifest.json') {
      if (extname(rel) !== '.png' || !PNG_SIG.every((b, i) => bytes[i] === b)) throw new Error(`assets/${rel}: only PNG rasters may ship`);
      const want = listed.get(rel);
      const digest = sha256Hex(bytes);
      if (!want || want.bytes !== bytes.byteLength || want.sha256 !== digest || want.ai_generated_pixels !== 0) {
        throw new Error(`assets/${rel} is missing from or out of sync with assets/manifest.json`);
      }
      seen.add(rel);
    }
    const dest = join(outDir, 'assets', rel);
    mkdirSync(dirname(dest), { recursive: true });
    writeFileSync(dest, bytes);
    files[`assets/${rel}`] = { bytes: bytes.byteLength, sha256: sha256Hex(bytes) };
    bytesTotal += bytes.byteLength;
  }
  for (const rel of listed.keys()) if (!seen.has(rel)) throw new Error(`assets/manifest.json lists missing file ${rel}`);
  return bytesTotal;
}

/** Strict CSP: no inline script or style anywhere (the build and the E2E suite fail on a violation). */
export const SITE_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** Sent on every site response: by `serveStaticSiteFile` locally and by Cloudflare Pages via `_headers`. */
export const SITE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'Content-Security-Policy': SITE_CSP,
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
};

/** Cloudflare Pages `_headers` file applying `SITE_SECURITY_HEADERS` to every path. */
export const SITE_HEADERS_FILE = `/*\n${Object.entries(SITE_SECURITY_HEADERS).map(([k, v]) => `  ${k}: ${v}\n`).join('')}`;

export function buildSakugraSite(opts: { outDir?: string } = {}): BuiltSiteSummary {
  const outDir = resolve(opts.outDir ?? DEFAULT_SITE_OUT_DIR);
  mkdirSync(outDir, { recursive: true });
  const files: Record<string, { bytes: number; sha256: string }> = {};
  let totalBytes = 0;

  const toCopy: string[] = [
    ...SITE_ASSET_FILES,
    ...SITE_OPTIONAL_ASSET_FILES.filter((n) => existsSync(join(SITE_SOURCE_DIR, n))),
  ];
  for (const name of toCopy) {
    const srcPath = join(SITE_SOURCE_DIR, name);
    if (!existsSync(srcPath)) throw new Error(`Missing flagship site asset: ${srcPath}`);
    const text = applySiteEnv(name, readFileSync(srcPath, 'utf8'));
    const bytes = new Uint8Array(Buffer.from(text, 'utf8'));
    if (/\p{Emoji_Presentation}/u.test(text)) {
      throw new Error(`Raw emoji forbidden in ${name}; use engraved Copperplate & Riso SVG icons (#ico-*)`);
    }
    // Disallow remote CSS imports / url() fetches (fonts, images) in every file
    if (/(?:@import\s*|url\(\s*)["']?(?:https?:)?\/\//i.test(text)) {
      throw new Error(`External CDN resource forbidden in ${name}`);
    }
    if (name.endsWith('.html')) {
      // Disallow external CDN scripts/stylesheets/fonts while allowing plain <a href="https://github.com/..."> links
      if (/<(script|link|img|iframe|source|video|audio|embed|object)\b[^>]*\b(?:src|href|data)=["'](?:https?:)?\/\//i.test(text)) {
        throw new Error(`External CDN resource forbidden in ${name}`);
      }
      // Local references must exist on disk once the cache-busting `?v=N` query and any `#fragment` are stripped
      for (const m of text.matchAll(/\b(?:src|href)="\.\/([^"?#]+)[^"]*"/g)) {
        if (!existsSync(join(SITE_SOURCE_DIR, m[1]))) throw new Error(`${name} references missing local file ./${m[1]}`);
      }
      for (const m of text.matchAll(/\b(?:src|href)="\.\/([^"?#]+\.(?:css|js))(\?v=\d+)?"/g)) {
        if (m[2] !== `?v=${SITE_CACHE_VERSION}`) throw new Error(`${name}: ./${m[1]} must be cache-busted with ?v=${SITE_CACHE_VERSION}`);
      }
      for (const m of text.matchAll(/<use\s+href="#(ico-[a-z0-9_]+)"/g)) {
        const symId = m[1];
        const iconKey = symId.slice(4) as SakugraIconId;
        const expected = `<symbol id="${symId}" viewBox="0 0 32 32">${SAKUGRA_ICON_BODIES[iconKey]}</symbol>`;
        if (!text.includes(expected)) {
          throw new Error(`SVG icon symbol #${symId} in ${name} is missing or out of sync with sakugraIcons.ts`);
        }
      }
    }
    if (name === 'scrollGpu.js' && bytes.byteLength >= SITE_GPU_MAX_BYTES) throw new Error(`scrollGpu.js is ${bytes.byteLength} bytes; must stay under ${SITE_GPU_MAX_BYTES}`);
    totalBytes += bytes.byteLength;
    const digest = sha256Hex(bytes);
    files[name] = { bytes: bytes.byteLength, sha256: digest };
    writeFileSync(join(outDir, name), bytes);
  }

  const textBytes = totalBytes;
  if (textBytes > SITE_MAX_TEXT_BYTES) {
    throw new Error(`Flagship site HTML+CSS+JS bytes ${textBytes} exceeds ${SITE_MAX_TEXT_BYTES} text budget`);
  }
  const assetBytes = copySiteAssets(outDir, files);
  totalBytes += assetBytes;
  const sumsSrc = join(SITE_SOURCE_DIR, 'downloads', 'SHA256SUMS.txt');
  if (existsSync(sumsSrc)) {
    const sumsBytes = new Uint8Array(readFileSync(sumsSrc));
    mkdirSync(join(outDir, 'downloads'), { recursive: true });
    writeFileSync(join(outDir, 'downloads', 'SHA256SUMS.txt'), sumsBytes);
    files['downloads/SHA256SUMS.txt'] = { bytes: sumsBytes.byteLength, sha256: sha256Hex(sumsBytes) };
    totalBytes += sumsBytes.byteLength;
  }
  const headerBytes = new Uint8Array(Buffer.from(SITE_HEADERS_FILE, 'utf8'));
  writeFileSync(join(outDir, '_headers'), headerBytes);
  files['_headers'] = { bytes: headerBytes.byteLength, sha256: sha256Hex(headerBytes) };
  totalBytes += headerBytes.byteLength;
  if (totalBytes > SITE_MAX_TOTAL_BYTES) {
    throw new Error(`Flagship site total bytes ${totalBytes} exceeds ${SITE_MAX_TOTAL_BYTES} budget`);
  }
  let firstViewBytes = 0;
  for (const f of SITE_FIRST_VIEW_FILES) {
    if (!files[f]) throw new Error(`First-viewport file ${f} was not built`);
    firstViewBytes += files[f].bytes;
  }
  if (firstViewBytes > SITE_FIRST_VIEW_MAX_BYTES) {
    throw new Error(`Flagship site first-viewport bytes ${firstViewBytes} exceeds ${SITE_FIRST_VIEW_MAX_BYTES} budget`);
  }
  const budget = {
    textBytes,
    assetBytes,
    firstViewBytes,
    totalBytes,
    limits: { text: SITE_MAX_TEXT_BYTES, firstView: SITE_FIRST_VIEW_MAX_BYTES, total: SITE_MAX_TOTAL_BYTES },
  };

  const manifest = {
    site: 'sakugra.com',
    ai_generated_pixels: 0,
    total_bytes: totalBytes,
    budget,
    files,
  };
  writeFileSync(join(outDir, 'site_manifest.json'), JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  return { outDir, totalBytes, budget, files };
}

/**
 * Serve `/site` (or root `/` on a standalone site server) from `siteDir` (defaults to `SITE_SOURCE_DIR`).
 * Returns `true` when the request matched and was answered.
 */
export function serveStaticSiteFile(
  req: IncomingMessage,
  res: ServerResponse,
  opts: { siteDir?: string; mountPrefix?: string } = {},
): boolean {
  const siteDir = resolve(opts.siteDir ?? SITE_SOURCE_DIR);
  const prefix = opts.mountPrefix ?? '/site';
  const pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;

  if (prefix !== '' && pathname === prefix) {
    res.writeHead(302, { location: `${prefix}/`, 'cache-control': 'no-store' });
    res.end();
    return true;
  }

  let rel = '';
  if (prefix === '') {
    rel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
  } else if (pathname.startsWith(`${prefix}/`)) {
    rel = pathname.slice(prefix.length + 1) || 'index.html';
  } else {
    return false;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('method not allowed');
    return true;
  }

  // Plain segments only (`assets/plates/x.png`): no dot-segments, empty segments, encodings or backslashes.
  if (rel.includes('..') || rel.includes('\\') || !/^[A-Za-z0-9_-][A-Za-z0-9._-]*(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)*$/.test(rel)) {
    res.writeHead(400, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('bad path');
    return true;
  }

  const target = join(siteDir, rel);
  const mime = SITE_MIME[extname(target).toLowerCase()];
  if (!mime || !existsSync(target) || !statSync(target).isFile()) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
    res.end('not found');
    return true;
  }

  const body = readFileSync(target);
  res.writeHead(200, {
    ...SITE_SECURITY_HEADERS,
    'cache-control': 'no-store',
    'cross-origin-resource-policy': 'same-origin',
    'content-type': mime,
    'content-length': String(body.byteLength),
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return true;
}
