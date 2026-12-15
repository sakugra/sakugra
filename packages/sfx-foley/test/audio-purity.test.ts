/**
 * P0.3 Deterministic audio source purity gate.
 *
 * Scans all TypeScript source files in `packages/sfx-foley/src`, `packages/asset-vault/src/p1`,
 * and `packages/contracts/src/music` for engine-dependent transcendentals, `**`, `Math.random`,
 * `Date`, `localeCompare`, and `Intl`. Every audio render path must use `detMath` and integer
 * or exact IEEE-754 arithmetic only.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const AUDIO_SOURCE_DIRS = [
  'packages/sfx-foley/src',
  'packages/asset-vault/src/p1',
  'packages/contracts/src/music',
] as const;

const FORBIDDEN_PATTERN =
  /\bMath\.(?:sin|cos|tan|asin|acos|atan|atan2|sinh|cosh|tanh|asinh|acosh|atanh|exp|expm1|log|log1p|log2|log10|pow|hypot|cbrt|random)\b|\*\*|\bDate\b|\blocaleCompare\b|\bIntl\b/g;

function walkTsFiles(dirAbs: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dirAbs, { withFileTypes: true })) {
    const full = join(dirAbs, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkTsFiles(full));
    } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
      out.push(full);
    }
  }
  return out.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

/**
 * Strip JS/TS block comments, line comments, and single/double-quoted string literals while
 * preserving newlines so reported line numbers match the original source file.
 */
function stripCommentsAndStrings(src: string): string {
  let out = '';
  let i = 0;
  const n = src.length;
  while (i < n) {
    const ch = src[i];
    const next = i + 1 < n ? src[i + 1] : '';
    if (ch === '/' && next === '*') {
      out += '  ';
      i += 2;
      while (i < n) {
        if (src[i] === '*' && i + 1 < n && src[i + 1] === '/') {
          out += '  ';
          i += 2;
          break;
        }
        out += src[i] === '\n' ? '\n' : ' ';
        i++;
      }
      continue;
    }
    if (ch === '/' && next === '/') {
      out += '  ';
      i += 2;
      while (i < n && src[i] !== '\n') {
        out += ' ';
        i++;
      }
      continue;
    }
    if (ch === '\'' || ch === '"') {
      const quote = ch;
      out += ' ';
      i++;
      while (i < n) {
        if (src[i] === '\\' && i + 1 < n) {
          out += src[i + 1] === '\n' ? ' \n' : '  ';
          i += 2;
          continue;
        }
        const cur = src[i];
        out += cur === '\n' ? '\n' : ' ';
        i++;
        if (cur === quote) break;
      }
      continue;
    }
    out += ch;
    i++;
  }
  return out;
}

function scanSourceForPurityViolations(source: string, label: string): string[] {
  const cleaned = stripCommentsAndStrings(source);
  const lines = cleaned.split('\n');
  const hits: string[] = [];
  for (let idx = 0; idx < lines.length; idx++) {
    const matches = lines[idx].match(FORBIDDEN_PATTERN);
    if (matches) {
      hits.push(`${label}:${idx + 1}: ${matches.join(', ')}`);
    }
  }
  return hits;
}

describe('P0.3 deterministic audio source purity', () => {
  it('catches forbidden math, exponentiation, randomness, and locale APIs in synthetic code', () => {
    const synthetic = [
      '/* JSDoc ** Math.sin Date */',
      'const msg = "Math.pow and ** in string";',
      'const a = Math.sin(1) + Math.pow(2, 3) + Math.atan2(1, 2) + Math.hypot(3, 4) + Math.cbrt(8);',
      'const b = x ** 2 + Math.random();',
      'const c = Date.now() + "a".localeCompare("b") + Intl.NumberFormat().format(1);',
    ].join('\n');
    const hits = scanSourceForPurityViolations(synthetic, 'synthetic.ts');
    expect(hits).toEqual([
      'synthetic.ts:3: Math.sin, Math.pow, Math.atan2, Math.hypot, Math.cbrt',
      'synthetic.ts:4: **, Math.random',
      'synthetic.ts:5: Date, localeCompare, Intl',
    ]);
  });

  for (const relDir of AUDIO_SOURCE_DIRS) {
    it(`has zero purity violations across ${relDir}`, () => {
      const files = walkTsFiles(join(REPO_ROOT, relDir));
      expect(files.length).toBeGreaterThan(0);
      const violations: string[] = [];
      for (const file of files) {
        const rel = relative(REPO_ROOT, file).replace(/\\/g, '/');
        violations.push(...scanSourceForPurityViolations(readFileSync(file, 'utf8'), rel));
      }
      expect(violations).toEqual([]);
    });
  }
});
