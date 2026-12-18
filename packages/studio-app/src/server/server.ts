/** Hardened local studio server (Node `http`, loopback-only, zero outbound network). */
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { type AddressInfo } from 'node:net';
import { extname, join, resolve } from 'node:path';
import { sakugraWebAsset } from '../brand/sakugraSealIcon.ts';
import { CinemaSceneDoc, ExportManifest, ExportTelemetry, GateReport, PixelPatch, StageSceneDoc, approveWorkflowStage, createInitialWorkflowState, isStageGateId, isWorkflowKind, sha256Hex, validate, validateSketchDocument, type Schema } from '@sakugra/contracts';
import { createWallStreetLightspeedCinemaDoc } from '@sakugra/cinema-gpu';
import { renderCinemaSceneVulkan } from '@sakugra/cinema-gpu/node';
import { renderAndMasterCinemaAudio } from '@sakugra/sfx-foley';
import { compileMemoryStage } from '../stage/memoryExport.ts';
import { handleAtelierRoute } from '../atelier/atelierApi.ts';
import { createAtelierFilmDocStore } from '../atelier/atelierFilmDoc.ts';
import { MIME, SECURITY_HEADERS } from './httpHeaders.ts';
import { feedbackProblem, listFeedback, saveFeedback } from '../feedback/feedbackStore.ts';
import { mcpRenderMessage } from './mcpMirrorValidate.ts';
import { serveStaticSiteFile } from '../../site/buildSite.ts';
import { renderStageMp4ToFile } from './ffmpegRender.ts';
import { PathError, confine, decodeUrlPath, isPathInside } from './paths.ts';
import { APP_DIR, DEFAULT_EXPORT_ROOT, DEFAULT_VENDOR_ROOT, REPO_ROOT, nodeHashRecipe, runGateCli, type GateRunner } from './proc.ts';
import { closeServer, listen } from './listen.ts';
import { LoopbackWsHub } from './wsLoopback.ts';
import { xraySpecFromInput, type XrayShowcaseSpec } from '../xrayShowcase/types.ts';
import { createMcpMirrorStreamer, validateMcpStepMessage } from './mcpMirrorStream.ts';
import { createBlenderBridgeRoutes } from './blenderBridgeApi.ts';
import { createDirectorStateStore } from './directorStateApi.ts';
import { planCreativeIdea } from '../coDirector.ts';
import { logDirectorTuple } from '../director/directorCorpusLogger.ts';

export const DEFAULT_PORT = 5185;
export const LOOPBACK_HOSTS = ['127.0.0.1', '::1'] as const;
export const SAKUGRA_TOKEN_HEADER = 'x-sakugra-token';
export const TOKEN_HEADER = 'x-sakugra-token';
export const MAX_BODY_BYTES = 64 * 1024 * 1024;
const MAX_EXPORT_FILES = 16;
const PROJECT_REL = '_project/project.json';

export interface StudioServerOptions {
  port?: number; appRoot?: string; exportRoot?: string; containRoot?: string; vendorRoot?: string;
  token?: string; runGate?: GateRunner; hashRecipe?: (recipe: string) => Promise<Record<string, string>>;
  maxBodyBytes?: number; sessionFile?: string | null;
}

export interface StudioServer {
  port: number; token: string; url: string; wsUrl: string; urls: string[];
  addresses: AddressInfo[]; exportRoot: string; buildId: string;
  broadcastWs: (message: Record<string, unknown>) => number; close: () => Promise<void>;
}

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

const bad = (m: string, status = 400): never => { throw new HttpError(status, m); };
const DIR_SEG = /^[a-z0-9][a-z0-9_]*$/;
const EXP_FILE = /^[a-z0-9][a-z0-9_]*\.(png|json)$/;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

export function exportDirProblems(dir: unknown): string[] {
  if (typeof dir !== 'string') return ['dir must be a string'];
  const segs = dir.split('/');
  if (segs.length < 1 || segs.length > 3) return ['dir must have 1 to 3 segments'];
  return segs.filter((s) => !DIR_SEG.test(s)).map((s) => `dir segment "${s}" must match [a-z0-9][a-z0-9_]*`);
}

const readJson = (file: string): unknown => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; } };
const obj = (body: unknown): Record<string, unknown> => (typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : bad('body must be an object'));
const dirOf = (body: unknown): string => {
  const dir = obj(body).dir, p = exportDirProblems(dir);
  if (p.length) bad(p[0]);
  return dir as string;
};

export async function startStudioServer(options: StudioServerOptions = {}): Promise<StudioServer> {
  const wantPort = options.port ?? DEFAULT_PORT;
  if (!Number.isInteger(wantPort) || wantPort < 0 || wantPort > 65535) throw new Error(`bad port ${wantPort}`);
  const appRoot = resolve(options.appRoot ?? APP_DIR), containRoot = resolve(options.containRoot ?? REPO_ROOT), exportRoot = resolve(options.exportRoot ?? DEFAULT_EXPORT_ROOT);
  if (!isPathInside(containRoot, exportRoot) || exportRoot === containRoot) throw new Error(`export root ${exportRoot} must be a directory inside ${containRoot}`);
  const vendorRoot = resolve(options.vendorRoot ?? DEFAULT_VENDOR_ROOT), token = options.token ?? randomBytes(32).toString('hex');
  if (!/^[A-Za-z0-9_-]{32,128}$/.test(token)) throw new Error('token must be 32 to 128 URL-safe characters');
  const tokenBytes = Buffer.from(token, 'utf8');
  const idxPath = join(appRoot, 'index.html');
  const buildId = existsSync(idxPath) ? sha256Hex(readFileSync(idxPath)).slice(0, 12) : 'dev';
  const runGate = options.runGate ?? runGateCli, hashRecipe = options.hashRecipe ?? nodeHashRecipe, maxBody = options.maxBodyBytes ?? MAX_BODY_BYTES;
  const sses = new Set<ServerResponse>();
  let lastStageDoc: StageSceneDoc | null = null;
  const pushSse = (p: Record<string, unknown>): void => { const chunk = `data: ${JSON.stringify(p)}\n\n`; for (const c of sses) if (!c.destroyed) c.write(chunk); };
  const relay = (msg: Record<string, unknown>): void => {
    if (msg.type === 'stage_apply' && msg.doc && validate(StageSceneDoc, msg.doc).length === 0) lastStageDoc = msg.doc as StageSceneDoc;
    pushSse(msg);
  };
  const wsHub = new LoopbackWsHub({ onStateUpdate: relay }), emit = (m: Record<string, unknown>): number => (pushSse(m), wsHub.broadcast(m));
  const mcpStreamer = createMcpMirrorStreamer(emit);
  // X-ray showcase: `api/xray/apply` broadcasts `xray_apply` (replayed to late SSE joiners), `api/xray/render` writes `_renders/<slug>/`.
  let lastXraySpec: XrayShowcaseSpec | null = null, xrayRendering = false;
  const xraySpecOf = (b: unknown): XrayShowcaseSpec => {
    try { return xraySpecFromInput(typeof b === 'object' && b !== null ? (b as { spec?: unknown }).spec : undefined); } catch (e) { throw new PathError(`spec: ${(e as Error).message}`); }
  };
  const doXrayRender = async (b: unknown): Promise<unknown> => {
    const spec = xraySpecOf(b);
    if (xrayRendering) throw new PathError('an x-ray render is already in progress');
    xrayRendering = true;
    try {
      // lazy: the showcase engine + ffmpeg exporter load only when a render is asked for
      const { renderXrayShowcaseToDir } = await import('../xrayShowcase/renderShowcaseMp4.ts');
      const heroFrame = (b as { heroFrame?: unknown }).heroFrame;
      const r = await renderXrayShowcaseToDir(spec, { exportRoot, heroFrame: typeof heroFrame === 'number' ? heroFrame : undefined });
      emit({ type: 'xray_mp4_rendered', path: r.files.mp4, sha256: r.sha256.mp4, frames: r.frames, format: spec.format });
      return r;
    } finally {
      xrayRendering = false;
    }
  };
  const blenderBridge = createBlenderBridgeRoutes({ exportRoot, emit });
  const directorState = createDirectorStateStore();
  let port = 0, hosts = new Set<string>(), origins = new Set<string>(), gateBusy = false;
  const filmDocs = createAtelierFilmDocStore();

  const send = (res: ServerResponse, status: number, type: string, body: Uint8Array | string, head = false): void => {
    const bytes = typeof body === 'string' ? Buffer.from(body, 'utf8') : body;
    let sent = false;
    const finish = (): void => {
      if (sent || res.headersSent || res.destroyed) return;
      sent = true; clearTimeout(timer);
      res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': type, 'content-length': String(bytes.byteLength) });
      res.end(head ? undefined : bytes);
    };
    const req = res.req, timer = setTimeout(finish, 2000);
    if (req.complete || req.readableEnded || req.destroyed) return finish();
    req.once('end', finish); req.once('close', finish); req.once('error', finish); req.resume();
  };
  const json = (res: ServerResponse, status: number, value: unknown): void => send(res, status, MIME['.json'], JSON.stringify(value));
  const ok = (res: ServerResponse, value: unknown): void => json(res, 200, value);
  const fail = (res: ServerResponse, status: number, error: string): void => json(res, status, { ok: false, error });

  const hostErr = (req: IncomingMessage): string | null => {
    let n = 0;
    for (let i = 0; i < req.rawHeaders.length; i += 2) if (req.rawHeaders[i].toLowerCase() === 'host') n++;
    return n !== 1 ? 'exactly one Host header is required' : hosts.has((req.headers.host ?? '').toLowerCase()) ? null : 'Host is not a loopback name with the studio port';
  };

  const originErr = (req: IncomingMessage, navOk: boolean): string | null => {
    const origin = req.headers.origin;
    if (origin !== undefined && !origins.has(origin.toLowerCase())) return 'Origin is not the studio';
    const site = req.headers['sec-fetch-site'];
    if (site !== undefined && site !== 'same-origin' && site !== 'none') {
      if (!(navOk && req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && req.headers['sec-fetch-dest'] === 'document')) return 'cross-site request';
    }
    return null;
  };

  const tokHdr = (req: IncomingMessage): string | undefined => {
    for (const h of [SAKUGRA_TOKEN_HEADER, TOKEN_HEADER]) { const v = req.headers[h]; if (typeof v === 'string' && v.length > 0) return v; }
    return undefined;
  };
  const tokOk = (got: string): boolean => { const b = Buffer.from(got, 'utf8'); return b.length === tokenBytes.length && timingSafeEqual(b, tokenBytes); };
  const tokErr = (req: IncomingMessage): { status: number; error: string } | null => {
    const got = tokHdr(req);
    return !got ? { status: 401, error: `missing ${SAKUGRA_TOKEN_HEADER} header` } : tokOk(got) ? null : { status: 403, error: 'wrong session token' };
  };
  const streamTokErr = (req: IncomingMessage, q: URLSearchParams): [number, string] | null => {
    const got = tokHdr(req) ?? q.get('token');
    return !got ? [401, `missing ${SAKUGRA_TOKEN_HEADER} header or token query parameter`] : tokOk(got) ? null : [403, 'wrong session token'];
  };

  const readBody = (req: IncomingMessage): Promise<unknown> =>
    new Promise((done, reject) => {
      const type = (req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase();
      const big = new HttpError(413, 'request body is too large');
      const early = type !== 'application/json' ? new HttpError(415, 'Content-Type must be application/json') : Number(req.headers['content-length'] ?? '0') > maxBody ? big : null;
      if (early) { req.resume(); return reject(early); }
      const chunks: Buffer[] = [];
      let size = 0;
      req.on('data', (c: Buffer) => {
        if (size > maxBody) return;
        size += c.length;
        if (size <= maxBody) return void chunks.push(c);
        chunks.length = 0; reject(big);
      });
      req.on('error', () => reject(new HttpError(400, 'request aborted')));
      req.on('end', () => {
        if (size > maxBody) return;
        try { done(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { reject(new HttpError(400, 'body is not valid JSON')); }
      });
    });

  const serveFile = (res: ServerResponse, root: string, rel: string, head: boolean): void => {
    const file = confine(root, rel);
    const type = MIME[extname(file).toLowerCase()];
    if (!type || !existsSync(file) || !statSync(file).isFile()) return fail(res, 404, 'not found');
    send(res, 200, type, readFileSync(file), head);
  };

  type Gate = { pass: boolean; status: string[] } | null;
  const listExp = (): { dir: string; files: string[]; gate: Gate }[] => {
    const out: { dir: string; files: string[]; gate: Gate }[] = [];
    const walk = (abs: string, rel: string[], depth: number): void => {
      if (depth > 3 || !existsSync(abs)) return;
      const names = readdirSync(abs).sort();
      if (names.includes('manifest.json') && rel.length > 0) {
        const rep = readJson(join(abs, 'gate_report.json')) as GateReport;
        const gate: Gate = validate(GateReport, rep).length === 0 ? { pass: rep.pass, status: rep.gates.map((g) => g.status) } : null;
        out.push({ dir: rel.join('/'), files: names.filter((n) => statSync(join(abs, n)).isFile()), gate });
      }
      for (const n of names) if (DIR_SEG.test(n) && statSync(join(abs, n)).isDirectory()) walk(join(abs, n), [...rel, n], depth + 1);
    };
    walk(exportRoot, [], 0);
    return out;
  };

  const writeText = (rel: string, text: string): string => {
    const file = confine(exportRoot, rel);
    mkdirSync(join(file, '..'), { recursive: true });
    writeFileSync(file, text);
    return sha256Hex(new Uint8Array(Buffer.from(text, 'utf8')));
  };

  const doExport = async (body: unknown): Promise<unknown> => {
    const dir = dirOf(body), b = body as { files?: unknown; verify?: unknown };
    if (typeof b.files !== 'object' || b.files === null || Array.isArray(b.files)) bad('files must be an object of base64 strings');
    const names = Object.keys(b.files as object).sort();
    if (names.length === 0 || names.length > MAX_EXPORT_FILES) bad(`files must hold 1 to ${MAX_EXPORT_FILES} entries`);
    const files: Record<string, Buffer> = {};
    for (const n of names) {
      if (!EXP_FILE.test(n)) bad(`file name "${n.slice(0, 60)}" must match [a-z0-9][a-z0-9_]*.(png|json)`);
      if (n === 'gate_report.json') bad('gate_report.json is written by the gate only');
      const b64 = (b.files as Record<string, unknown>)[n];
      if (typeof b64 !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) bad(`file "${n}" is not base64`);
      files[n] = Buffer.from(b64 as string, 'base64');
      if (n.endsWith('.png') && !PNG_SIG.every((v, i) => files[n][i] === v)) bad(`file "${n}" is not a PNG`);
    }
    if (!files['manifest.json']) bad('manifest.json is missing');
    const parsed = <T>(n: string, schema: Schema<T>): T => {
      let v: T;
      try { v = JSON.parse(files[n].toString('utf8')) as T; } catch { bad(`${n} is not valid JSON`); }
      const errs = validate(schema, v!);
      if (errs.length) bad(`${n}: ${errs[0]}`);
      return v!;
    };
    const manifest = parsed('manifest.json', ExportManifest);
    if (dir !== `${manifest.character}/${manifest.anim}`) bad(`dir must be ${manifest.character}/${manifest.anim} (character/anim of the manifest)`);
    for (const [k, ref] of Object.entries(manifest.files)) {
      if (!ref) continue;
      if (!files[ref.path]) bad(`manifest.files.${k} names ${ref.path}, which was not sent`);
      if (sha256Hex(new Uint8Array(files[ref.path])) !== ref.sha256) bad(`manifest.files.${k} hash does not match the bytes sent`);
    }
    const recipe = files['telemetry.json'] ? parsed('telemetry.json', ExportTelemetry).recipe : null;
    const target = confine(exportRoot, dir), paths = Object.fromEntries(names.map((n) => [n, confine(exportRoot, `${dir}/${n}`)]));
    mkdirSync(target, { recursive: true });
    for (const old of readdirSync(target)) {
      const p = join(target, old);
      if ((EXP_FILE.test(old) || old === 'gate_report.json') && statSync(p).isFile()) rmSync(p, { force: true });
    }
    const written: Record<string, string> = {};
    for (const n of names) { writeFileSync(paths[n], files[n]); written[n] = sha256Hex(new Uint8Array(files[n])); }
    let node = { checked: false, match: false, detail: 'not requested' };
    if (b.verify === true) {
      if (!recipe) node = { checked: false, match: false, detail: 'no telemetry.json, so no recipe to re-run' };
      else try {
        const h = await hashRecipe(recipe), diff = [...new Set([...Object.keys(h), ...names])].sort().filter((n) => h[n] !== written[n]);
        node = { checked: true, match: diff.length === 0, detail: diff.length === 0 ? `${names.length} files identical` : `differs: ${diff.join(', ')}` };
      } catch (e) { node = { checked: true, match: false, detail: `Node run failed: ${(e as Error).message.slice(0, 200)}` }; }
    }
    return { ok: true, dir, written, node };
  };

  const expTarget = (body: unknown): string => {
    const t = confine(exportRoot, dirOf(body));
    if (!existsSync(join(t, 'manifest.json'))) bad('no export in that directory', 404);
    return t;
  };
  const doGate = async (body: unknown): Promise<unknown> => {
    const t = expTarget(body);
    if (gateBusy) bad('a gate run is already in progress', 409);
    gateBusy = true;
    try {
      const browser = (body as { browser?: unknown }).browser === true;
      const run = await runGate([t], { browser });
      return run.error || run.reports.length !== 1 ? { ok: false, error: run.error ?? 'gate returned no report' } : { ok: true, report: run.reports[0], browser_leg: browser };
    } finally { gateBusy = false; }
  };
  const delExport = (body: unknown): unknown => {
    const dir = dirOf(body);
    rmSync(expTarget(body), { recursive: true, force: true });
    rmSync(confine(exportRoot, `_patches/${dir}.patches.json`), { force: true });
    return { ok: true, dir };
  };
  const doProject = (body: unknown): unknown => {
    const p = obj(body).project;
    if (typeof p !== 'object' || p === null || Array.isArray(p)) bad('project must be an object');
    const text = JSON.stringify(p, null, 2) + '\n';
    if (Buffer.byteLength(text) > 2 * 1024 * 1024) bad('project is larger than 2 MB', 413);
    return { ok: true, path: PROJECT_REL, sha256: writeText(PROJECT_REL, text) };
  };
  const doPatches = (body: unknown): unknown => {
    const dir = dirOf(body);
    const list = (body as { patches?: unknown }).patches;
    if (!Array.isArray(list) || list.length > 512) bad('patches must be an array of at most 512 PixelPatch objects');
    for (let i = 0; i < (list as unknown[]).length; i++) {
      const errs = validate(PixelPatch, (list as unknown[])[i]);
      if (errs.length) bad(`patches[${i}]: ${errs[0]}`);
    }
    const rel = `_patches/${dir}.patches.json`;
    return { ok: true, path: rel, count: (list as unknown[]).length, sha256: writeText(rel, JSON.stringify(list, null, 2) + '\n') };
  };
  const stageDoc = (body: unknown, slugged: boolean): StageSceneDoc => {
    const d = obj(body).doc;
    const errs = validate(StageSceneDoc, d);
    if (errs.length) bad(`doc: ${errs[0]}`);
    const doc = d as StageSceneDoc;
    if (slugged && !DIR_SEG.test(doc.slug)) bad('doc.slug must match [a-z0-9][a-z0-9_]*');
    return (lastStageDoc = doc);
  };
  const doStageApply = (body: unknown): unknown => {
    const doc = stageDoc(body, false);
    return { ok: true, slug: doc.slug, sse_clients: sses.size, ws_clients: emit({ type: 'stage_apply', doc }) };
  };
  const doStageMem = (body: unknown): unknown => {
    const doc = stageDoc(body, true);
    const spec = compileMemoryStage(doc);
    const rel = `_memories/${doc.slug}.memory.json`;
    const sha256 = writeText(rel, JSON.stringify(spec, null, 2) + '\n');
    emit({ type: 'stage_memory_exported', path: rel, memoryId: doc.slug });
    return { ok: true, path: rel, sha256, spec };
  };
  const doStageRender = async (body: unknown): Promise<unknown> => {
    const doc = stageDoc(body, true), b = body as { width?: unknown; height?: unknown; maxFrames?: unknown };
    const [width, height] = [b.width === undefined ? 320 : Number(b.width), b.height === undefined ? 180 : Number(b.height)];
    if (!Number.isInteger(width) || width < 64 || width > 1920 || !Number.isInteger(height) || height < 64 || height > 1920) bad('width and height must be integers in 64..1920');
    const rel = `_renders/${doc.slug}.mp4`;
    const r = await renderStageMp4ToFile({ doc, outPath: confine(exportRoot, rel), width, height, maxFrames: b.maxFrames === undefined ? undefined : Number(b.maxFrames) });
    emit({ type: 'stage_mp4_rendered', path: rel, sha256: r.sha256, frames: r.frames });
    return { ok: true, path: rel, bytes: r.bytes, sha256: r.sha256, frames: r.frames, fps: r.fps, width: r.width, height: r.height };
  };
  const doCinema = (body: unknown): unknown => {
    const b = obj(body) as { doc?: unknown; width?: unknown; height?: unknown; maxFrames?: unknown };
    const doc = b.doc ? (b.doc as CinemaSceneDoc) : createWallStreetLightspeedCinemaDoc({ durationSec: 6.0 });
    const errs = validate(CinemaSceneDoc, doc);
    if (errs.length) bad(`doc: ${errs[0]}`);
    if (!DIR_SEG.test(doc.slug)) bad('doc.slug must match [a-z0-9][a-z0-9_]*');
    const [w, h, mf] = [b.width, b.height, b.maxFrames].map((v) => (v === undefined ? undefined : Number(v)));
    const [rel, revRel] = [`_renders/${doc.slug}.mp4`, `_reviews/${doc.slug}_review_60fps.mp4`];
    const m = renderAndMasterCinemaAudio(doc, { repoRoot: containRoot });
    const r = renderCinemaSceneVulkan({ doc, outPath: confine(exportRoot, rel), reviewOutPath: confine(exportRoot, revRel), repoRoot: containRoot, width: w, height: h, maxFrames: mf, wavBytes: m.wavBytes });
    emit({ type: 'cinema_mp4_rendered', path: rel, reviewPath: revRel, sha256: r.sha256, frames: r.frames });
    return { ok: true, path: rel, reviewPath: revRel, bytes: r.bytes, reviewBytes: r.reviewBytes, sha256: r.sha256, frames: r.frames, fps: r.fps, width: r.width, height: r.height, integratedLufs: m.integratedLufs, effectiveRenderFps: r.effectiveRenderFps };
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const [method, rawUrl] = [req.method ?? '', req.url ?? ''];
    if (rawUrl.length > 2048) return fail(res, 414, 'request target is too long');
    const hp = hostErr(req); if (hp) return fail(res, 403, hp);
    const rel = decodeUrlPath(rawUrl);
    if (await handleAtelierRoute(req, res, { token, allowedHosts: hosts, appRoot, filmDocs })) return;
    const isApi = rel === 'api' || rel.startsWith('api/'), isVendor = rel.startsWith('vendor/');
    const op = originErr(req, !isApi && !isVendor); if (op) return fail(res, 403, op);

    if (method === 'POST') {
      const writes: Record<string, (body: unknown) => unknown> = {
        'api/export': doExport, 'api/export/delete': delExport, 'api/gate': doGate, 'api/patches': doPatches, 'api/project': doProject,
        'api/stage/apply': doStageApply, 'api/stage/memory': doStageMem, 'api/stage/render': doStageRender, 'api/cinema/render': doCinema,
        'api/xray/apply': (b) => {
          const spec = (lastXraySpec = xraySpecOf(b));
          return { ok: true, slug: spec.slug, format: spec.format, sse_clients: sses.size, ws_clients: emit({ type: 'xray_apply', spec }) };
        },
        'api/xray/render': doXrayRender,
        'api/feedback': (b) => { const p = feedbackProblem(b); if (p) bad(p); return saveFeedback(b); },
        'api/mcp-mirror': (b) => {
          const m = mcpRenderMessage(b); if ('error' in m) bad(m.error);
          const r = mcpStreamer.broadcastRender(m as Exclude<typeof m, { error: string }>);
          return { ok: true, sse_clients: sses.size, ws_clients: r.wsClients, jobId: r.jobId };
        },
        'api/mcp-step': (b) => {
          const s = validateMcpStepMessage(b); if ('error' in s) bad(s.error);
          return { ok: true, sse_clients: sses.size, ws_clients: mcpStreamer.broadcastStep(s as Exclude<typeof s, { error: string }>) };
        },
        ...blenderBridge.posts(bad),
        'api/bridge/push': (b) => { const r = blenderBridge.push(b); if (!r.ok) bad(r.error); return r; },
        'api/director-state': (b) => {
          const r = directorState.update(b); if (!r.ok) bad(r.error);
          emit({ type: 'director_state', state: directorState.get() });
          return r;
        },
        'api/stage/approve': (b) => {
          const { pick, stage, workflow } = obj(b);
          if (pick !== undefined && pick !== 'A' && pick !== 'B') bad('pick must be "A" or "B"');
          if (workflow !== undefined && !isWorkflowKind(workflow)) bad('unknown workflow');
          const cur = directorState.get();
          const base = isWorkflowKind(workflow) && workflow !== cur.workflowState.workflow ? createInitialWorkflowState(workflow, { grit: cur.grit }) : cur.workflowState;
          if (stage !== undefined && !(isStageGateId(stage) && base.stages.includes(stage))) bad(`stage must be one of ${base.stages.join(', ')}`);
          const next = approveWorkflowStage(base, { pick: pick as 'A' | 'B' | undefined, stage: isStageGateId(stage) ? stage : undefined });
          const cartridgeId = next.candidates.find((c) => c.id === next.selectedCandidate)?.cartridgeId;
          const r = directorState.update({ workflowState: next, ...(cartridgeId ? { cartridgeId } : {}) });
          if (!r.ok) bad(r.error);
          emit({ type: 'director_state', state: directorState.get() });
          return r;
        },
        'api/sketch': (b) => {
          const { sketchDoc, updatedBy } = obj(b);
          if (updatedBy !== undefined && updatedBy !== 'user' && updatedBy !== 'llm') bad('updatedBy must be "user" or "llm"');
          // A missing `sketchDoc` is an error: clearing takes an explicit null.
          if (sketchDoc !== null && !validateSketchDocument(sketchDoc)) bad('sketchDoc must be a valid sketch document or null');
          const r = directorState.update({ sketchDoc, sketchUpdatedBy: updatedBy ?? 'user' });
          if (!r.ok) bad(r.error);
          emit({ type: 'director_state', state: directorState.get() });
          return r;
        },
        'api/direct': (b) => {
          if (!b || typeof b !== 'object' || Array.isArray(b)) bad('body must be an object');
          const rec = b as Record<string, unknown>;
          const prompt = typeof rec.prompt === 'string' ? rec.prompt.trim() : '';
          if (!prompt || prompt.length > 2000) bad('prompt must be a non-empty string <= 2000 chars');
          const plan = planCreativeIdea(prompt, { history: true, intent: 'motion_60fps' });
          const cartridgeId = typeof rec.cartridgeId === 'string' && rec.cartridgeId ? rec.cartridgeId : plan.cartridge.id;
          const detail = typeof rec.detail === 'number' && Number.isFinite(rec.detail) ? rec.detail : directorState.get().detail;
          const summary = typeof rec.summary === 'string' && rec.summary ? rec.summary.slice(0, 1000) : `${plan.cartridge.shortCode} · ${plan.cartridge.title} · detail ${detail}`;
          const whyWeTrimmedThis = typeof rec.whyWeTrimmedThis === 'string' ? rec.whyWeTrimmedThis.slice(0, 1000) : plan.restraint.whyWeTrimmedThis.slice(0, 1000);
          const patch: Record<string, unknown> = {
            cartridgeId,
            detail,
            detailUpdatedBy: 'user',
            userPromptNote: prompt,
            lastLlmStep: { tool: 'sakugra_direct', summary, whyWeTrimmedThis },
          };
          if (rec.environmentMode !== undefined) patch.environmentMode = rec.environmentMode;
          if (rec.computeMode !== undefined) patch.computeMode = rec.computeMode;
          if (rec.wildcardCounterPitch !== undefined) patch.wildcardCounterPitch = rec.wildcardCounterPitch;
          const r = directorState.update(patch);
          if (!r.ok) bad(r.error);
          const st = directorState.get();
          logDirectorTuple({
            sessionId: 'studio_ui',
            subject: 'live_monitor',
            cartridgeId,
            cameraMode: plan.camera.mode,
            detail: st.detail,
            idea: prompt,
            mocapMode: plan.mocapMode,
            params: { environmentMode: st.environmentMode, computeMode: st.computeMode, wildcardCounterPitch: st.wildcardCounterPitch },
            outputSha256: typeof rec.sha256 === 'string' && /^[0-9a-f]{64}$/.test(rec.sha256) ? rec.sha256 : sha256Hex(new TextEncoder().encode(`${cartridgeId}:${st.detail}:${prompt}`)),
            ai_generated_pixels: 0,
          });
          emit({ type: 'director_state', state: st });
          return { ok: true, state: st, plan: { cartridgeId, cameraMode: plan.camera.mode, whyWeTrimmedThis } };
        },
      };
      const write = writes[rel]; if (!write) return fail(res, 404, 'not found');
      const tp = tokErr(req); if (tp) return fail(res, tp.status, tp.error);
      return ok(res, await write(await readBody(req)));
    }
    if (method !== 'GET' && method !== 'HEAD') return fail(res, 405, 'method not allowed');
    const head = method === 'HEAD';

    if (rel === 'api/healthz') return ok(res, { ok: true, app: 'sakugra-studio', pid: process.pid, port, buildId });
    if (rel === 'api/session') return ok(res, { ok: true, token, port, export_root: exportRoot.replace(/\\/g, '/'), mediapipe_vendored: existsSync(join(vendorRoot, 'VENDOR.json')) });
    if (rel === 'api/events') {
      let query: URLSearchParams;
      try { query = new URL(rawUrl, 'http://127.0.0.1').searchParams; } catch { return fail(res, 400, 'bad query string'); }
      const tp = streamTokErr(req, query); if (tp) return fail(res, tp[0], tp[1]);
      res.writeHead(200, { ...SECURITY_HEADERS, 'content-type': 'text/event-stream; charset=utf-8', ...(head ? {} : { connection: 'keep-alive' }) });
      if (head) return void res.end();
      req.socket.setTimeout(0); res.write(': stream-open\n\n');
      if (lastStageDoc) res.write(`data: ${JSON.stringify({ type: 'stage_apply', doc: lastStageDoc })}\n\n`);
      if (lastXraySpec) res.write(`data: ${JSON.stringify({ type: 'xray_apply', spec: lastXraySpec })}\n\n`);
      const curDir = directorState.get();
      if (curDir.detailSeq > 0 || curDir.lastLlmStep !== null) {
        res.write(`data: ${JSON.stringify({ type: 'director_state', state: curDir })}\n\n`);
      }
      sses.add(res);
      const drop = (): boolean => sses.delete(res);
      req.on('close', drop); res.on('close', drop).on('error', drop);
      return;
    }
    if (rel === 'api/exports') return ok(res, { ok: true, exports: listExp() });
    if (rel === 'api/feedback') return ok(res, { ok: true, entries: listFeedback() });
    if (rel === 'api/bridge/status') return ok(res, blenderBridge.status());
    const bg = blenderBridge.get(rel, rawUrl); if (bg) return 'png' in bg ? send(res, 200, 'image/png', bg.png, head) : ok(res, bg.json);
    if (rel === 'api/director-state') return ok(res, { ok: true, state: directorState.get() });
    if (rel === 'api/project') return ok(res, { ok: true, project: readJson(confine(exportRoot, PROJECT_REL)) });
    if (rel.startsWith('api/exports/')) return serveFile(res, exportRoot, rel.slice('api/exports/'.length), head);
    if (isApi) return fail(res, 404, 'not found');
    if (rel.startsWith('vendor/mediapipe/')) return existsSync(vendorRoot) ? serveFile(res, vendorRoot, rel.slice('vendor/mediapipe/'.length), head) : fail(res, 404, 'the MediaPipe bundle is not vendored in this build');
    if (isVendor) return fail(res, 404, 'not found');
    if ((rel === 'site' || rel.startsWith('site/')) && serveStaticSiteFile(req, res, { mountPrefix: '/site' })) return;
    const icon = sakugraWebAsset(rel);
    return icon ? send(res, 200, icon.type, icon.body, head) : serveFile(res, appRoot, rel === '' ? 'index.html' : rel, head);
  };

  const onRequest = (req: IncomingMessage, res: ServerResponse): void => {
    handle(req, res).catch((e: unknown) => {
      if (res.headersSent) return void res.destroy();
      if (e instanceof HttpError) fail(res, e.status, e.message);
      else if (e instanceof PathError) fail(res, 400, e.message);
      else fail(res, 500, 'internal error');
    });
  };

  const onUpgrade = (req: IncomingMessage, socket: import('node:stream').Duplex, head: Buffer): void => {
    const hp = hostErr(req); if (hp) return wsHub.refuseUpgrade(socket, 403, hp);
    const op = originErr(req, false); if (op) return wsHub.refuseUpgrade(socket, 403, op);
    let parsedUrl: URL;
    try { parsedUrl = new URL(req.url ?? '/', 'http://127.0.0.1'); } catch { return wsHub.refuseUpgrade(socket, 400, 'bad upgrade URL'); }
    if (parsedUrl.pathname !== '/api/ws') return wsHub.refuseUpgrade(socket, 404, 'not found');
    const tp = streamTokErr(req, parsedUrl.searchParams);
    if (tp) return wsHub.refuseUpgrade(socket, tp[0], tp[1]);
    wsHub.acceptUpgrade(req, socket, head);
  };

  const make = (): Server => {
    const s = createServer({ requestTimeout: 60000, headersTimeout: 15000, keepAliveTimeout: 5000, maxHeaderSize: 16384 }, onRequest);
    s.maxHeadersCount = 64;
    return s.on('upgrade', onUpgrade);
  };
  let servers: Server[] = [];
  for (let attempt = 0; ; attempt++) {
    const v4 = make();
    await listen(v4, LOOPBACK_HOSTS[0], wantPort);
    const got = (v4.address() as AddressInfo).port;
    const v6 = make();
    try {
      await listen(v6, LOOPBACK_HOSTS[1], got);
      servers = [v4, v6]; port = got; break;
    } catch (e) {
      await closeServer(v4);
      if (wantPort === 0 && (e as NodeJS.ErrnoException).code === 'EADDRINUSE' && attempt < 8) continue;
      throw e;
    }
  }
  hosts = new Set([`127.0.0.1:${port}`, `localhost:${port}`, `[::1]:${port}`]);
  origins = new Set([...hosts].map((h) => `http://${h}`));
  const addresses = servers.map((s) => s.address() as AddressInfo);
  for (const a of addresses) {
    if (!(LOOPBACK_HOSTS as readonly string[]).includes(a.address)) {
      await Promise.all(servers.map(closeServer));
      throw new Error(`refusing to serve: a listener is bound to ${a.address}`);
    }
  }
  const [url, wsUrl] = [`http://127.0.0.1:${port}/`, `ws://127.0.0.1:${port}/api/ws`];
  const sessionFile = options.sessionFile ? resolve(options.sessionFile) : null;
  if (sessionFile) {
    mkdirSync(join(sessionFile, '..'), { recursive: true, mode: 0o700 });
    writeFileSync(sessionFile, JSON.stringify({ pid: process.pid, port, url, ws_url: wsUrl, token, export_root: exportRoot.replace(/\\/g, '/'), started_at: new Date().toISOString() }, null, 2) + '\n', { mode: 0o600 });
  }

  return {
    port, token, url, wsUrl, urls: [url, `http://[::1]:${port}/`], addresses, exportRoot, buildId,
    broadcastWs: (message) => { relay(message); return wsHub.broadcast(message); },
    close: async () => {
      for (const c of sses) c.end();
      sses.clear();
      wsHub.closeAll();
      if (sessionFile) rmSync(sessionFile, { force: true });
      await Promise.all(servers.map(closeServer));
    },
  };
}
