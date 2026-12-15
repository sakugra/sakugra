import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';

/** Pinned SHA-256 fixtures. Run with CF_UPDATE_GOLDEN=1 to (re)write after an intentional change. */
export function makeGolden(metaUrl: string, file: string): (key: string, value: string) => void {
  const path = fileURLToPath(new URL(file, metaUrl));
  const data: Record<string, string> = existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : {};
  return (key, value) => {
    if (process.env.CF_UPDATE_GOLDEN === '1') {
      data[key] = value;
      const sorted = Object.fromEntries(Object.keys(data).sort().map((k) => [k, data[k]]));
      writeFileSync(path, JSON.stringify(sorted, null, 2) + '\n');
      return;
    }
    expect(data[key], `golden "${key}" is missing; run with CF_UPDATE_GOLDEN=1`).toBeDefined();
    expect(value, `golden "${key}"`).toBe(data[key]);
  };
}
