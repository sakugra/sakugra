/**
 * Blender 5.x live bridge routes for the loopback studio server:
 *  - `GET /api/bridge/status`: current bridge link state, camera, and light metadata.
 *  - `POST /api/bridge/push`: validates a pushed `.glb`, `.obj`, or `.png` asset, writes it
 *    confined under `<exportRoot>/_bridge/`, and broadcasts `blender_push` over SSE/WS.
 *    Accepts the canonical `{ name, format, dataBase64, camera?, light? }` body and the legacy
 *    bridge 1.0 `{ glbBase64, scene }` body.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { sha256Hex } from '@sakugra/contracts';
import { confine } from './paths.ts';

export type BlenderBridgeFormat = 'glb' | 'obj' | 'png';

export interface BlenderCamera {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
}

export interface BlenderLight {
  az: number;
  el: number;
}

export interface BlenderBridgeStatus {
  ok: true;
  connected: boolean;
  blenderVersion: string | null;
  lastPushAt: string | null;
  lastAssetName: string | null;
  pushCount: number;
  lastCamera: BlenderCamera | null;
  lastLight: BlenderLight | null;
  liveSyncEnabled: boolean;
  currentFrame: number | null;
  fps: number | null;
  activeObject: string | null;
  sceneHash: string | null;
  queuedCommands: number;
  lastLiveAt: string | null;
  lastPlateAt: string | null;
}

export const COWORK_COMMANDS = ['set_camera', 'set_lights', 'set_frame', 'set_timeline_markers', 'import_audio_track', 'append_asset', 'set_shading_mode', 'capture_viewport_plate'] as const;
export const PLATE_PASSES = ['beauty', 'char_mask', 'char_normal', 'depth_mist', 'lineart'] as const;
export interface CoworkCommand { seq: number; type: (typeof COWORK_COMMANDS)[number]; params: Record<string, unknown>; at: string }
type Res<T = object> = ({ ok: true } & T) | { ok: false; error: string };
type PlateInfo = Record<string, { sha256: string; bytes: number }>;

export interface BlenderPushPayload {
  name: string;
  format: BlenderBridgeFormat;
  dataBase64: string;
  blenderVersion?: string;
  camera?: BlenderCamera;
  light?: BlenderLight;
  cartridgeId?: string;
}

export interface BlenderBridgeAsset {
  id: string;
  name: string;
  kind: 'glb' | 'obj' | 'sprite';
  format: BlenderBridgeFormat;
  relPath: string;
  sha256: string;
  bytes: number;
  dataBase64: string;
  blenderVersion: string;
  camera?: BlenderCamera;
  light?: BlenderLight;
  cartridgeId?: string;
  ai_generated_pixels: 0;
  createdAt: string;
}

const MAX_BYTES = 24 * 1024 * 1024;
const MAX_B64_CHARS = 32 * 1024 * 1024 + 8;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const GLB_MAGIC = [0x67, 0x6c, 0x54, 0x46]; // 'glTF'
const CARTRIDGE_ID = /^[a-z][a-z0-9_]{0,63}$/;
const PREVIEW_REL = '_bridge/preview.png';
const REL_PATH = /^[A-Za-z0-9_][A-Za-z0-9_./-]{0,200}$/;
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const int = (v: unknown, lo: number, hi: number): v is number => typeof v === 'number' && Number.isInteger(v) && v >= lo && v <= hi;
const strs = (v: unknown, max: number): v is string[] => Array.isArray(v) && v.length <= max && v.every((x) => typeof x === 'string' && x.length > 0 && x.length <= 128 && !/[\0\r\n<>]/.test(x));
const safeRel = (v: unknown): v is string => typeof v === 'string' && REL_PATH.test(v) && !v.includes('..') && !v.includes('//');

function parseVec3(raw: unknown, label: string): [number, number, number] | { error: string } {
  if (!Array.isArray(raw) || raw.length !== 3 || raw.some((v) => typeof v !== 'number' || !Number.isFinite(v))) {
    return { error: `${label} must be a 3-number tuple` };
  }
  return [raw[0] as number, raw[1] as number, raw[2] as number];
}

function parseCamera(raw: unknown): BlenderCamera | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'camera must be an object' };
  const c = raw as Record<string, unknown>;
  const position = parseVec3(c.position, 'camera.position');
  if ('error' in position) return position;
  const target = parseVec3(c.target, 'camera.target');
  if ('error' in target) return target;
  if (typeof c.fov !== 'number' || !Number.isFinite(c.fov) || c.fov < 10 || c.fov > 150) {
    return { error: 'camera.fov must be a finite number in 10..150' };
  }
  return { position, target, fov: c.fov };
}

function parseLight(raw: unknown): BlenderLight | { error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { error: 'light must be an object' };
  const l = raw as Record<string, unknown>;
  if (typeof l.az !== 'number' || !Number.isFinite(l.az) || l.az < -180 || l.az > 180) {
    return { error: 'light.az must be a finite number in -180..180' };
  }
  if (typeof l.el !== 'number' || !Number.isFinite(l.el) || l.el < -90 || l.el > 90) {
    return { error: 'light.el must be a finite number in -90..90' };
  }
  return { az: l.az, el: l.el };
}

function toSafeSlug(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '_')
    .replace(/^[_-]+|[_-]+$/g, '')
    .slice(0, 64);
}

/** Map the legacy bridge 1.0 `{ glbBase64, scene }` body onto the canonical payload; validation stays in `push`. */
function fromLegacyPayload(b: Record<string, unknown>): Record<string, unknown> {
  const scene = (b.scene && typeof b.scene === 'object' && !Array.isArray(b.scene) ? b.scene : {}) as Record<string, unknown>;
  const stem = typeof scene.glb_path === 'string' ? (scene.glb_path.split(/[\\/]/).pop() ?? '').replace(/\.glb$/i, '') : '';
  return {
    name: toSafeSlug(stem) || 'blender_push',
    format: 'glb',
    dataBase64: b.glbBase64,
    ...(typeof scene.blender_version === 'string' ? { blenderVersion: scene.blender_version } : {}),
  };
}

/** Validate a co-work command's params against its allowlisted shape (unknown keys rejected); returns normalized params or an error. */
function parseCommandParams(type: string, p: Record<string, unknown>): Record<string, unknown> | { error: string } {
  const extra = (keys: string[]): { error: string } | null => {
    const k = Object.keys(p).find((x) => !keys.includes(x));
    return k ? { error: `unexpected param "${k}"` } : null;
  };
  switch (type) {
    case 'set_camera': { const c = parseCamera(p); return 'error' in c ? c : extra(['position', 'target', 'fov']) ?? { ...c }; }
    case 'set_lights': {
      if (!Array.isArray(p.lights) || p.lights.length < 1 || p.lights.length > 16) return { error: 'lights must be an array of 1..16' };
      const lights = [];
      for (const l of p.lights) { const r = parseLight(l); if ('error' in r) return r; lights.push(r); }
      return extra(['lights']) ?? { lights };
    }
    case 'set_frame': return int(p.frame, 0, 1_000_000) ? extra(['frame']) ?? { frame: p.frame } : { error: 'frame must be an integer in 0..1000000' };
    case 'set_timeline_markers': {
      if (!Array.isArray(p.markers) || p.markers.length > 256) return { error: 'markers must be an array of at most 256' };
      const markers = [];
      for (const m of p.markers) {
        if (!isObj(m) || !int(m.frame, 0, 1_000_000) || !strs([m.name], 1)) return { error: 'marker needs integer frame and short name' };
        markers.push({ frame: m.frame, name: m.name });
      }
      return extra(['markers']) ?? { markers };
    }
    case 'import_audio_track': return safeRel(p.relPath) && /\.(wav|flac|mp3|ogg)$/i.test(p.relPath) ? extra(['relPath']) ?? { relPath: p.relPath } : { error: 'relPath must be a confined relative audio path' };
    case 'append_asset': return safeRel(p.relPath) && /\.(glb|obj|blend)$/i.test(p.relPath) ? extra(['relPath']) ?? { relPath: p.relPath } : { error: 'relPath must be a confined relative asset path' };
    case 'set_shading_mode': return ['solid', 'material', 'rendered', 'wireframe'].includes(p.mode as string) ? extra(['mode']) ?? { mode: p.mode } : { error: 'mode must be solid, material, rendered, or wireframe' };
    default: return extra([]) ?? {}; // capture_viewport_plate takes no params
  }
}

export function createBlenderBridgeRoutes(opts: {
  exportRoot: string;
  emit: (m: Record<string, unknown>) => number;
}): {
  status: () => BlenderBridgeStatus;
  push: (body: unknown) => { ok: true; asset: BlenderBridgeAsset; status: BlenderBridgeStatus } | { ok: false; error: string };
  liveState: (body: unknown) => Res<{ status: BlenderBridgeStatus }>;
  enqueueCommand: (body: unknown) => Res<{ seq: number }>;
  pollCommands: (sinceSeq: number) => { ok: true; commands: CoworkCommand[]; ack: number; nextSeq: number };
  pushPlate: (body: unknown) => Res<{ passes: PlateInfo; previewRelPath: string | null }>;
  getPreviewPng: () => Buffer | null;
  /** Co-work POST route map; `fail` throws the server's 400. The caller token-checks every write. */
  posts: (fail: (m: string) => never) => Record<string, (b: unknown) => unknown>;
  /** Co-work GET routes: JSON or PNG, or null when `rel` is not one (or no preview exists). */
  get: (rel: string, rawUrl: string) => { json: unknown } | { png: Buffer } | null;
} {
  let connected = false;
  let blenderVersion: string | null = null;
  let lastPushAt: string | null = null;
  let lastAssetName: string | null = null;
  let pushCount = 0;
  let lastCamera: BlenderCamera | null = null;
  let lastLight: BlenderLight | null = null;
  let liveSyncEnabled = false;
  let currentFrame: number | null = null;
  let fps: number | null = null;
  let activeObject: string | null = null;
  let sceneHash: string | null = null;
  let lastLiveAt: string | null = null;
  let lastPlateAt: string | null = null;
  let seq = 0;
  let queue: CoworkCommand[] = [];

  const status = (): BlenderBridgeStatus => ({
    ok: true,
    connected,
    blenderVersion,
    lastPushAt,
    lastAssetName,
    pushCount,
    lastCamera,
    lastLight,
    liveSyncEnabled,
    currentFrame,
    fps,
    activeObject,
    sceneHash,
    queuedCommands: queue.length,
    lastLiveAt,
    lastPlateAt,
  });

  const push = (
    body: unknown,
  ): { ok: true; asset: BlenderBridgeAsset; status: BlenderBridgeStatus } | { ok: false; error: string } => {
    if (!body || typeof body !== 'object' || Array.isArray(body)) {
      return { ok: false, error: 'body must be an object' };
    }
    const raw = body as Record<string, unknown>;
    const b = raw.dataBase64 === undefined && raw.glbBase64 !== undefined ? fromLegacyPayload(raw) : raw;
    if (typeof b.name !== 'string' || b.name.trim().length === 0 || b.name.length > 80) {
      return { ok: false, error: 'name must be a non-empty string of at most 80 characters' };
    }
    const name = b.name.trim();
    const slug = toSafeSlug(name);
    if (!slug || !/^[a-z0-9][a-z0-9_-]*$/.test(slug)) {
      return { ok: false, error: 'name must sanitize to a non-empty [a-z0-9_-] slug' };
    }
    if (b.format !== 'glb' && b.format !== 'obj' && b.format !== 'png') {
      return { ok: false, error: 'format must be glb, obj, or png' };
    }
    const format: BlenderBridgeFormat = b.format;
    if (
      typeof b.dataBase64 !== 'string' ||
      b.dataBase64.length === 0 ||
      b.dataBase64.length > MAX_B64_CHARS ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(b.dataBase64)
    ) {
      return { ok: false, error: 'dataBase64 must be a valid non-empty base64 string' };
    }
    const bytes = Buffer.from(b.dataBase64, 'base64');
    if (bytes.byteLength === 0 || bytes.byteLength > MAX_BYTES) {
      return { ok: false, error: 'decoded asset exceeds 24 MB limit or is empty' };
    }

    if (format === 'glb') {
      if (bytes.byteLength < 12 || !GLB_MAGIC.every((v, i) => bytes[i] === v)) {
        return { ok: false, error: 'dataBase64 does not hold a valid GLB header' };
      }
    } else if (format === 'png') {
      if (bytes.byteLength < 8 || !PNG_SIG.every((v, i) => bytes[i] === v)) {
        return { ok: false, error: 'dataBase64 does not hold a valid PNG signature' };
      }
    } else {
      if (bytes.toString('utf8').trim().length === 0) {
        return { ok: false, error: 'OBJ payload must be non-empty UTF-8 text' };
      }
    }

    let ver = '5.3';
    if (b.blenderVersion !== undefined) {
      if (typeof b.blenderVersion !== 'string' || b.blenderVersion.trim().length === 0 || b.blenderVersion.length > 32 || /[\0\r\n<>]/.test(b.blenderVersion)) {
        return { ok: false, error: 'blenderVersion must be a string of 1..32 characters' };
      }
      ver = b.blenderVersion.trim();
    }

    let camera: BlenderCamera | undefined;
    if (b.camera !== undefined) {
      const parsed = parseCamera(b.camera);
      if ('error' in parsed) return { ok: false, error: parsed.error };
      camera = parsed;
    }

    let light: BlenderLight | undefined;
    if (b.light !== undefined) {
      const parsed = parseLight(b.light);
      if ('error' in parsed) return { ok: false, error: parsed.error };
      light = parsed;
    }

    let cartridgeId: string | undefined;
    if (b.cartridgeId !== undefined) {
      if (typeof b.cartridgeId !== 'string' || !CARTRIDGE_ID.test(b.cartridgeId)) {
        return { ok: false, error: 'cartridgeId must be a lowercase id' };
      }
      cartridgeId = b.cartridgeId;
    }

    const relPath = `_bridge/${slug}.${format}`;
    const absPath = confine(opts.exportRoot, relPath);
    mkdirSync(dirname(absPath), { recursive: true });
    writeFileSync(absPath, bytes);

    const sha256 = sha256Hex(new Uint8Array(bytes));
    const createdAt = new Date().toISOString();
    connected = true;
    blenderVersion = ver;
    lastPushAt = createdAt;
    lastAssetName = name;
    pushCount += 1;
    if (camera) lastCamera = camera;
    if (light) lastLight = light;

    const curStatus = status();
    const asset: BlenderBridgeAsset = {
      id: `bridge_${slug}_${sha256.slice(0, 8)}`,
      name,
      kind: format === 'png' ? 'sprite' : format,
      format,
      relPath,
      sha256,
      bytes: bytes.byteLength,
      dataBase64: b.dataBase64,
      blenderVersion: ver,
      ...(camera ? { camera } : {}),
      ...(light ? { light } : {}),
      ...(cartridgeId ? { cartridgeId } : {}),
      ai_generated_pixels: 0,
      createdAt,
    };

    opts.emit({ type: 'blender_push', asset, status: curStatus });
    return { ok: true, asset, status: curStatus };
  };

  const liveState = (body: unknown): Res<{ status: BlenderBridgeStatus }> => {
    if (!isObj(body)) return { ok: false, error: 'body must be an object' };
    const out: Record<string, unknown> = {};
    let cam: BlenderCamera | undefined;
    let light: BlenderLight | undefined;
    if (body.camera !== undefined) { const c = parseCamera(body.camera); if ('error' in c) return { ok: false, error: c.error }; out.camera = cam = c; }
    if (body.lights !== undefined) {
      if (!Array.isArray(body.lights) || body.lights.length > 16) return { ok: false, error: 'lights must be an array of at most 16' };
      const ls: BlenderLight[] = [];
      for (const l of body.lights) { const r = parseLight(l); if ('error' in r) return { ok: false, error: r.error }; ls.push(r); }
      out.lights = ls; light = ls[0];
    }
    if (body.frame !== undefined) { if (!int(body.frame, 0, 1_000_000)) return { ok: false, error: 'frame must be an integer in 0..1000000' }; out.frame = body.frame; }
    if (body.fps !== undefined) { if (typeof body.fps !== 'number' || !(body.fps >= 1 && body.fps <= 240)) return { ok: false, error: 'fps must be a number in 1..240' }; out.fps = body.fps; }
    for (const k of ['selectedObjects', 'poseBones'] as const) {
      if (body[k] !== undefined) { if (!strs(body[k], 256)) return { ok: false, error: `${k} must be an array of at most 256 short strings` }; out[k] = body[k]; }
    }
    if (body.sceneHash !== undefined) { if (typeof body.sceneHash !== 'string' || !/^[0-9a-f]{8,64}$/.test(body.sceneHash)) return { ok: false, error: 'sceneHash must be 8..64 lowercase hex chars' }; out.sceneHash = body.sceneHash; }
    connected = true; liveSyncEnabled = true; lastLiveAt = new Date().toISOString();
    if (cam) lastCamera = cam;
    if (light) lastLight = light;
    if (typeof out.frame === 'number') currentFrame = out.frame;
    if (typeof out.fps === 'number') fps = out.fps;
    if (Array.isArray(out.selectedObjects)) activeObject = (out.selectedObjects[0] as string | undefined) ?? null;
    if (typeof out.sceneHash === 'string') sceneHash = out.sceneHash;
    const st = status();
    opts.emit({ type: 'blender_live_state', ...out, status: st });
    return { ok: true, status: st };
  };

  const enqueueCommand = (body: unknown): Res<{ seq: number }> => {
    if (!isObj(body)) return { ok: false, error: 'body must be an object' };
    if (typeof body.type !== 'string' || !(COWORK_COMMANDS as readonly string[]).includes(body.type)) return { ok: false, error: `type must be one of ${COWORK_COMMANDS.join(', ')}` };
    if (body.params !== undefined && !isObj(body.params)) return { ok: false, error: 'params must be an object' };
    const params = parseCommandParams(body.type, (body.params as Record<string, unknown> | undefined) ?? {});
    if ('error' in params) return { ok: false, error: String(params.error) };
    if (queue.length >= 256) return { ok: false, error: 'command queue full' };
    queue.push({ seq: ++seq, type: body.type as CoworkCommand['type'], params, at: new Date().toISOString() });
    return { ok: true, seq };
  };

  const pollCommands = (sinceSeq: number): { ok: true; commands: CoworkCommand[]; ack: number; nextSeq: number } => {
    const ack = Number.isInteger(sinceSeq) && sinceSeq > 0 ? sinceSeq : 0;
    queue = queue.filter((c) => c.seq > ack); // polling with `since` acks everything up to it
    return { ok: true, commands: [...queue], ack, nextSeq: seq + 1 };
  };

  const decodePng = (v: unknown, label: string): Buffer | string => {
    if (typeof v !== 'string' || v.length === 0 || v.length > MAX_B64_CHARS || !/^[A-Za-z0-9+/]*={0,2}$/.test(v)) return `${label} must be a valid base64 string`;
    const b = Buffer.from(v, 'base64');
    return b.byteLength < 8 || b.byteLength > MAX_BYTES || !PNG_SIG.every((x, i) => b[i] === x) ? `${label} must be a PNG of at most 24 MB` : b;
  };

  const pushPlate = (body: unknown): Res<{ passes: PlateInfo; previewRelPath: string | null }> => {
    if (!isObj(body) || !isObj(body.passes)) return { ok: false, error: `passes must be an object with ${PLATE_PASSES.join(', ')}` };
    const decoded: [string, Buffer][] = [];
    for (const k of PLATE_PASSES) { const r = decodePng(body.passes[k], `passes.${k}`); if (typeof r === 'string') return { ok: false, error: r }; decoded.push([k, r]); }
    let preview: Buffer | null = null;
    if (body.preview !== undefined) { const r = decodePng(body.preview, 'preview'); if (typeof r === 'string') return { ok: false, error: r }; preview = r; }
    const passes: PlateInfo = {};
    mkdirSync(confine(opts.exportRoot, '_bridge'), { recursive: true });
    for (const [k, b] of decoded) {
      writeFileSync(confine(opts.exportRoot, `_bridge/plate_${k}.png`), b);
      passes[k] = { sha256: sha256Hex(new Uint8Array(b)), bytes: b.byteLength };
    }
    if (preview) writeFileSync(confine(opts.exportRoot, PREVIEW_REL), preview);
    connected = true; lastPlateAt = new Date().toISOString();
    const previewRelPath = preview ? PREVIEW_REL : null;
    opts.emit({ type: 'blender_plate', passes, previewRelPath, at: lastPlateAt, status: status() });
    return { ok: true, passes, previewRelPath };
  };

  const getPreviewPng = (): Buffer | null => {
    try { return readFileSync(confine(opts.exportRoot, PREVIEW_REL)); } catch { return null; }
  };

  const chk = <T extends { ok: boolean }>(fail: (m: string) => never, r: T): T => (r.ok ? r : fail((r as unknown as { error: string }).error));
  const posts = (fail: (m: string) => never): Record<string, (b: unknown) => unknown> => ({
    'api/bridge/live-state': (b) => chk(fail, liveState(b)),
    'api/bridge/command': (b) => chk(fail, enqueueCommand(b)),
    'api/bridge/plate': (b) => chk(fail, pushPlate(b)),
  });
  const get = (rel: string, rawUrl: string): { json: unknown } | { png: Buffer } | null => {
    if (rel === 'api/bridge/commands') return { json: pollCommands(Number(new URL(rawUrl, 'http://127.0.0.1').searchParams.get('since'))) };
    const png = rel === 'api/bridge/preview.png' ? getPreviewPng() : null;
    return png ? { png } : null;
  };

  return { status, push, liveState, enqueueCommand, pollCommands, pushPlate, getPreviewPng, posts, get };
}
