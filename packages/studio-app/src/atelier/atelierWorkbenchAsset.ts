import { readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { APP_DIR } from '../server/proc.ts';

export const ATELIER_WORKBENCH_PREFIX = '/atelier-workbench/';
export const ATELIER_WORKBENCH_ASSET = 'assets/film-workbench.js';

export function sendAtelierWorkbenchAsset(req: IncomingMessage, res: ServerResponse, path: string, root = APP_DIR): number {
  if (req.method !== 'GET' && req.method !== 'HEAD') return 405;
  const relative = path.slice(ATELIER_WORKBENCH_PREFIX.length);
  if (!/^assets\/[A-Za-z0-9_-]+\.js$/.test(relative)) return 404;
  let body: Buffer;
  try { body = readFileSync(join(root, relative)); } catch { return 404; }
  res.writeHead(200, {
    'content-type': 'text/javascript; charset=utf-8', 'content-length': body.length,
    'x-content-type-options': 'nosniff', 'cross-origin-resource-policy': 'same-origin', 'cache-control': 'no-store',
  });
  res.end(req.method === 'HEAD' ? undefined : body);
  return 200;
}
