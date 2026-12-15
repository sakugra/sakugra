#!/usr/bin/env node
/**
 * One-command live checkout & Patreon link updater for sakugra.com (Path C).
 *
 * Usage:
 *   node tools/set-live-links.ts \
 *     --stripe https://buy.stripe.com/YOUR_25_USD_LINK \
 *     --patreon https://www.patreon.com/YOUR_HANDLE
 *
 * Updates `data-checkout="founder"` and/or `data-checkout="patreon"` across
 * `packages/studio-app/site/index.html` and `packages/studio-app/site/download.html`,
 * verifies the site bundle with `buildSakugraSite()`, and re-materializes the
 * `sakugra-pro` and `sakugra-mcp` release mirrors via `tools/sakugra-split.ts`
 * (pass `--no-split` to skip mirror materialization).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSakugraSite, SITE_SOURCE_DIR } from '../packages/studio-app/site/buildSite.ts';

const STRIPE_RE = /^https:\/\/(?:buy|checkout)\.stripe\.com\/[A-Za-z0-9_/-]+$/;
const PATREON_RE = /^https:\/\/(?:www\.)?patreon\.com\/[A-Za-z0-9_/-]+$/;
const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_OUT_ROOT = resolve(REPO_ROOT, '..');

function arg(flag: string): string | null {
  const idx = process.argv.indexOf(flag);
  if (idx === -1) return null;
  const val = process.argv[idx + 1];
  if (!val || val.startsWith('--')) throw new Error(`Missing value after ${flag}`);
  return val.trim();
}

function main(): void {
  const stripeUrl = arg('--stripe');
  const patreonUrl = arg('--patreon');
  const outRoot = arg('--out-root') ?? DEFAULT_OUT_ROOT;
  const skipSplit = process.argv.includes('--no-split');

  if (!stripeUrl && !patreonUrl) {
    console.error('Usage: node tools/set-live-links.ts [--stripe https://buy.stripe.com/...] [--patreon https://www.patreon.com/...] [--no-split]');
    process.exit(1);
  }
  if (stripeUrl && !STRIPE_RE.test(stripeUrl)) {
    throw new Error(`Invalid --stripe URL: expected ${STRIPE_RE}`);
  }
  if (patreonUrl && !PATREON_RE.test(patreonUrl)) {
    throw new Error(`Invalid --patreon URL: expected ${PATREON_RE}`);
  }

  const targets = ['index.html', 'download.html'];
  for (const name of targets) {
    const filePath = resolve(SITE_SOURCE_DIR, name);
    let html = readFileSync(filePath, 'utf8');
    let founderHits = 0;
    let patreonHits = 0;
    if (stripeUrl) {
      html = html.replace(/(data-checkout="founder" href=")[^"]*/g, (_m, head: string) => {
        founderHits++;
        return head + stripeUrl;
      });
      if (founderHits === 0) throw new Error(`No data-checkout="founder" anchor found in ${name}`);
    }
    if (patreonUrl) {
      html = html.replace(/(data-checkout="patreon" href=")[^"]*/g, (_m, head: string) => {
        patreonHits++;
        return head + patreonUrl;
      });
      if (patreonHits === 0) throw new Error(`No data-checkout="patreon" anchor found in ${name}`);
    }
    writeFileSync(filePath, html, 'utf8');
    console.log(`Updated ${name}: founder=${founderHits}, patreon=${patreonHits}`);
  }

  const built = buildSakugraSite();
  console.log(
    `Built sakugra.com bundle -> ${built.outDir} (firstView=${built.budget.firstViewBytes} B, total=${built.budget.totalBytes} B)`,
  );

  if (!skipSplit) {
    execFileSync(process.execPath, [resolve(REPO_ROOT, 'tools/sakugra-split.ts'), '--out-root', outRoot], {
      cwd: REPO_ROOT,
      stdio: 'inherit',
    });
    console.log(`Refreshed sakugra-pro and sakugra-mcp under ${outRoot}.`);
    console.log('Next step when ready to deploy live:');
    console.log(`  cd ${resolve(outRoot, 'sakugra-pro')} && git status && git add -A && git commit -m "Path C live Stripe + Patreon links" && git push origin main`);
  }
}

main();
