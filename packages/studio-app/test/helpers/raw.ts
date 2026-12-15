/**
 * Raw-socket HTTP client for the security tests. `fetch` and `URL` normalise `..` segments
 * and refuse forged `Host` headers, so attacks are written to the socket byte for byte.
 */
import { existsSync, readdirSync, statSync } from 'node:fs';
import { connect } from 'node:net';
import { join } from 'node:path';

export interface RawResponse {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
  text: string;
}

export interface RawRequest {
  method?: string;
  /** Request target, sent exactly as given (no normalisation). */
  path: string;
  /** Header lines. `host: null` sends no Host header; a missing `host` key sends the honest one. */
  headers?: Record<string, string | null>;
  body?: string | Uint8Array;
  /** Address to connect to. Default 127.0.0.1. */
  address?: string;
  /** Extra raw header lines appended verbatim (for duplicate headers). */
  rawHeaderLines?: string[];
  version?: '1.0' | '1.1';
}

export function raw(port: number, r: RawRequest): Promise<RawResponse> {
  return new Promise((done, fail) => {
    const address = r.address ?? '127.0.0.1';
    const sock = connect({ host: address, port });
    const chunks: Buffer[] = [];
    const timer = setTimeout(() => {
      sock.destroy();
      fail(new Error(`raw request to ${address}:${port} timed out`));
    }, 15000);
    sock.on('error', (e) => {
      clearTimeout(timer);
      fail(e);
    });
    sock.on('data', (c: Buffer) => chunks.push(c));
    sock.on('close', () => {
      clearTimeout(timer);
      const all = Buffer.concat(chunks);
      const split = all.indexOf('\r\n\r\n');
      const headText = (split >= 0 ? all.subarray(0, split) : all).toString('latin1');
      const lines = headText.split('\r\n');
      const status = Number(/^HTTP\/1\.[01] (\d{3})/.exec(lines[0] ?? '')?.[1] ?? 0);
      const headers: Record<string, string> = {};
      for (const line of lines.slice(1)) {
        const i = line.indexOf(':');
        if (i > 0) headers[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
      }
      const body = split >= 0 ? all.subarray(split + 4) : Buffer.alloc(0);
      done({ status, headers, body, text: body.toString('utf8') });
    });
    const body = r.body === undefined ? null : typeof r.body === 'string' ? Buffer.from(r.body, 'utf8') : Buffer.from(r.body);
    const headers: Record<string, string | null> = { connection: 'close', ...(r.headers ?? {}) };
    const honest = address.includes(':') ? `[${address}]:${port}` : `${address}:${port}`;
    if (!('host' in headers)) headers.host = honest;
    if (body && !('content-length' in headers)) headers['content-length'] = String(body.length);
    let head = `${r.method ?? 'GET'} ${r.path} HTTP/${r.version ?? '1.1'}\r\n`;
    for (const k of Object.keys(headers)) if (headers[k] !== null) head += `${k}: ${headers[k]}\r\n`;
    for (const line of r.rawHeaderLines ?? []) head += `${line}\r\n`;
    sock.write(head + '\r\n');
    if (body) sock.write(body);
  });
}

/** Every file under `root`, as sorted forward-slash relative paths. */
export function tree(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string, rel: string): void => {
    if (!existsSync(dir)) return;
    for (const n of readdirSync(dir).sort()) {
      const p = join(dir, n);
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(p).isDirectory()) walk(p, r);
      else out.push(r);
    }
  };
  walk(root, '');
  return out;
}

/** Try a TCP connect; resolves true when something accepts the connection. */
export function accepts(address: string, port: number, timeoutMs = 1500): Promise<boolean> {
  return new Promise((done) => {
    const sock = connect({ host: address, port });
    const finish = (v: boolean): void => {
      clearTimeout(timer);
      sock.destroy();
      done(v);
    };
    const timer = setTimeout(() => finish(false), timeoutMs);
    sock.once('connect', () => finish(true));
    sock.once('error', () => finish(false));
  });
}
