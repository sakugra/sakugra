/**
 * Client of the studio's own local server. Same origin only, and every write carries the
 * session token read from `/api/session`. When the page is served by something else (the
 * gate's static server, `vite dev`), `connect()` returns false and the studio shows the
 * disk features as not connected; nothing here ever throws into the page.
 */
import { type GateReport, type PixelPatch } from '@sakugra/contracts';
import { toBase64 } from './dom.ts';

export interface Session {
  token: string;
  port: number;
  export_root: string;
  mediapipe_vendored: boolean;
}

export interface ExportEntry {
  dir: string;
  files: string[];
  gate: { pass: boolean; status: string[] } | null;
}

export interface ExportReply {
  ok: boolean;
  error?: string;
  dir?: string;
  written?: Record<string, string>;
  node?: { checked: boolean; match: boolean; detail: string };
}

export interface GateReply {
  ok: boolean;
  error?: string;
  report?: GateReport;
  browser_leg?: boolean;
}

const TOKEN_HEADER = 'X-Sakugra-Token';

export class StudioApi {
  session: Session | null = null;
  /** Why the server is not connected, for the status line. */
  reason = 'not asked yet';

  async connect(): Promise<boolean> {
    try {
      const r = await fetch('/api/session', { cache: 'no-store' });
      if (!r.ok) {
        this.reason = `this page is not served by the studio server (HTTP ${r.status})`;
        return false;
      }
      const body = (await r.json()) as Partial<Session> & { ok?: boolean };
      if (body.ok !== true || typeof body.token !== 'string' || body.token.length < 32) {
        this.reason = 'the server did not hand out a session token';
        return false;
      }
      this.session = { token: body.token, port: Number(body.port), export_root: String(body.export_root), mediapipe_vendored: body.mediapipe_vendored === true };
      this.reason = '';
      return true;
    } catch (e) {
      this.reason = `no studio server (${(e as Error).message})`;
      return false;
    }
  }

  get connected(): boolean {
    return this.session !== null;
  }

  private async post<T extends { ok: boolean; error?: string }>(path: string, body: unknown): Promise<T> {
    if (!this.session) return { ok: false, error: `not connected: ${this.reason}` } as T;
    try {
      const r = await fetch(path, { method: 'POST', cache: 'no-store', headers: { 'Content-Type': 'application/json', [TOKEN_HEADER]: this.session.token }, body: JSON.stringify(body) });
      const reply = (await r.json().catch(() => ({ ok: false, error: `HTTP ${r.status}` }))) as T;
      if (!r.ok && reply.ok !== false) return { ok: false, error: `HTTP ${r.status}` } as T;
      return reply;
    } catch (e) {
      return { ok: false, error: (e as Error).message } as T;
    }
  }

  async listExports(): Promise<ExportEntry[]> {
    if (!this.session) return [];
    try {
      const r = await fetch('/api/exports', { cache: 'no-store' });
      if (!r.ok) return [];
      return ((await r.json()) as { exports: ExportEntry[] }).exports ?? [];
    } catch {
      return [];
    }
  }

  /** One file of an export on disk, or null. */
  async readFile(dir: string, name: string): Promise<Uint8Array | null> {
    if (!this.session) return null;
    try {
      const r = await fetch(`/api/exports/${dir}/${name}`, { cache: 'no-store' });
      return r.ok ? new Uint8Array(await r.arrayBuffer()) : null;
    } catch {
      return null;
    }
  }

  async readJson<T>(dir: string, name: string): Promise<T | null> {
    const bytes = await this.readFile(dir, name);
    if (!bytes) return null;
    try {
      return JSON.parse(new TextDecoder().decode(bytes)) as T;
    } catch {
      return null;
    }
  }

  writeExport(dir: string, files: Record<string, Uint8Array>, verify: boolean): Promise<ExportReply> {
    const b64: Record<string, string> = {};
    for (const name of Object.keys(files)) b64[name] = toBase64(files[name]);
    return this.post<ExportReply>('/api/export', { dir, files: b64, verify });
  }

  runGate(dir: string, browser: boolean): Promise<GateReply> {
    return this.post<GateReply>('/api/gate', { dir, browser });
  }

  savePatches(dir: string, patches: PixelPatch[]): Promise<{ ok: boolean; error?: string; path?: string; count?: number }> {
    return this.post('/api/patches', { dir, patches });
  }

  deleteExport(dir: string): Promise<{ ok: boolean; error?: string; dir?: string }> {
    return this.post('/api/export/delete', { dir });
  }

  /** The project saved by the studio server, or null (not connected, none saved, or no such endpoint). */
  async loadProject<T>(): Promise<T | null> {
    if (!this.session) return null;
    try {
      const r = await fetch('/api/project', { cache: 'no-store', headers: { [TOKEN_HEADER]: this.session.token } });
      if (!r.ok) return null;
      return ((await r.json()) as { project?: T }).project ?? null;
    } catch {
      return null;
    }
  }

  saveProject(project: unknown): Promise<{ ok: boolean; error?: string }> {
    return this.post('/api/project', { project });
  }
}
