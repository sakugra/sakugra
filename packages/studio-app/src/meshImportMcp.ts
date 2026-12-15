/**
 * `sakugra_import_mesh` (Node): repo-relative / inline `.obj`, base64 `.glb` or vault-preset mesh import with a
 * 720x280 turntable contact sheet and a Zero-AI receipt, plus `masterShowcaseAudio` (the S0-S5 showcase master the
 * X-ray exporter scores with). Took over the live parts of the retired `portal*` modules. 0 AI pixels, 0 AI samples.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  CinemaSceneDoc,
  Xoshiro128,
  assertValid,
  createProvenanceReceipt,
  encodePng,
  sha256Hex,
  type FoleyCueSpec,
  type LayerStyleOverride,
  type ProvenanceAssetEntry,
  type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import { p1, p5 } from '@sakugra/asset-vault';
import { createSakugraBrandIdentCinemaDoc } from '@sakugra/cinema-gpu';
import { rasterizeMeshTwoSidedGbuffer, shadeGbufferWithOverride, type MeshGeometryBuffers } from '@sakugra/pixel-renderer';
import { normalizeImportedMesh, parseGlbMesh, parseObjMesh, type ImportedMesh } from '@sakugra/rig-core';
import { CytomicSvf, masterCueList, renderAndMasterCinemaAudio, type MasteredCinemaAudio } from '@sakugra/sfx-foley';
import type { SakugraToolDef, McpToolResult } from './mcpToolsSpec.ts';
import { confine } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT, REPO_ROOT } from './server/proc.ts';
import { base64ToBytes, importedMeshToBuffers, type StudioToolContext } from './studioToolContext.ts';

/** The vaulted 3D mesh preset offered by `sakugra_import_mesh`. */
export const MESH_VAULT_PRESETS = [
  { id: 'peony_bouquet', label: 'Botanical Peony' },
] as const;

type Shading = 'smooth' | 'flat';
const VAULT_IDS: readonly string[] = MESH_VAULT_PRESETS.map((v) => v.id);
const vaultCache = new Map<string, ImportedMesh>();

/** Vault preset mesh, normalised to a 2 m span and cached per shading mode. */
export function resolveVaultMesh(id: string, shading: Shading = 'smooth'): ImportedMesh {
  if (!VAULT_IDS.includes(id)) throw new Error(`unknown vault mesh "${id}" (use ${VAULT_IDS.join(', ')})`);
  const key = `${id}|${shading}`;
  let mesh = vaultCache.get(key);
  if (!mesh) {
    const m = p1.merge(p5.buildPeonyBouquet().meshes);
    const raw = { positions: Float32Array.from(m.pos), normals: Float32Array.from(m.nrm), indices: m.idx, partIds: m.part, tones: m.tone, format: 'procedural' as const, name: id };
    vaultCache.set(key, (mesh = normalizeImportedMesh(raw, { align: 'origin', targetSpanM: 2, shading })));
  }
  return mesh;
}

export const MESH_IMPORT_MCP_TOOLS: readonly SakugraToolDef[] = [
  {
    name: 'sakugra_import_mesh',
    description:
      'Import a 3D mesh (repo-relative .obj/.glb, inline .obj text, base64 .glb or a vault preset): normalised vertex/triangle counts, bounds and a 720x280 turntable contact sheet (front, 3/4, two-sided X-ray) with a Zero-AI receipt.',
    inputSchema: {
      type: 'object',
      properties: {
        meshRelPath: { type: 'string', description: 'Repo-relative .obj or .glb file.' },
        objText: { type: 'string' },
        glbBase64: { type: 'string' },
        vaultPreset: { type: 'string', enum: VAULT_IDS },
        shading: { type: 'string', enum: ['smooth', 'flat'] },
        outRelPath: { type: 'string', description: 'Optional .png path under the export root for the contact sheet.' },
      },
      additionalProperties: false,
    },
  },
];

function failure(error: string): McpToolResult {
  return { isError: true, structured: { ok: false, error }, content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }] };
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v ? v : undefined);
const shadingOf = (v: unknown): Shading | undefined => (v === 'smooth' || v === 'flat' ? v : undefined);

/** A repo-relative `.obj` / `.glb`, confined inside the repository. */
export function loadMeshFile(relPath: string, shading?: Shading): ImportedMesh {
  const abs = confine(REPO_ROOT, relPath.replace(/\\/g, '/'));
  const name = relPath.split('/').pop()!.replace(/\.[^.]+$/, '');
  if (/\.obj$/i.test(relPath)) return parseObjMesh(readFileSync(abs, 'utf8'), { shading, name });
  if (/\.glb$/i.test(relPath)) return parseGlbMesh(new Uint8Array(readFileSync(abs)), { shading, name });
  throw new Error('meshRelPath must end in .obj or .glb');
}

const SHEET_W = 720, SHEET_H = 280, PANEL_W = 240;
const PANELS: readonly { yawDeg: number; ov: LayerStyleOverride; cart: string }[] = [
  { yawDeg: 0, cart: 'dore_engraving', ov: { passMode: 'smooth_shaded', bgHex: '181613', inkHex: 'f4efe6', accentHex: 'd6361f' } },
  { yawDeg: 45, cart: 'dore_engraving', ov: { passMode: 'smooth_shaded', bgHex: '11100e', inkHex: 'f4efe6', accentHex: '2f5ce0' } },
  { yawDeg: 20, cart: 'sobel_ascii', ov: { passMode: 'xray_translucent', bgHex: '05070d', inkHex: 'eef6ff', accentHex: '58a6ff', gridOpacity: 0.35 } },
];

/** Front, 3/4 and two-sided X-ray views side by side (720x280), vermilion rules between them. */
export function renderTurntableContactSheet(buffers: MeshGeometryBuffers): Uint8Array {
  const rgba = new Uint8Array(SHEET_W * SHEET_H * 4);
  PANELS.forEach((p, i) => {
    const gbuf = rasterizeMeshTwoSidedGbuffer(buffers, PANEL_W, SHEET_H, { yawRad: (p.yawDeg * Math.PI) / 180, pitchRad: 0.14, zoom: 1 });
    const img = shadeGbufferWithOverride(gbuf, p.cart, p.ov).rgba;
    for (let y = 0; y < SHEET_H; y++) rgba.set(img.subarray(y * PANEL_W * 4, (y + 1) * PANEL_W * 4), (y * SHEET_W + i * PANEL_W) * 4);
    if (i > 0) for (let y = 0; y < SHEET_H; y++) rgba.set([0xd6, 0x36, 0x1f, 255], (y * SHEET_W + i * PANEL_W) * 4);
  });
  return encodePng(SHEET_W, SHEET_H, rgba);
}

function provenance(bundleId: string, cartridges: readonly string[], kernels: readonly string[], assets: readonly ProvenanceAssetEntry[]): SakugraProvenanceReceipt {
  const seed = parseInt(sha256Hex(new TextEncoder().encode(bundleId + assets.map((a) => a.sha256).join(''))).slice(0, 8), 16);
  const r = createProvenanceReceipt({ bundleId, seed, styleCartridges: [...new Set(cartridges)], kernels, assets });
  return { ...r, zero_ai_attestation: { ...r.zero_ai_attestation, ai_generated_samples: 0 } as SakugraProvenanceReceipt['zero_ai_attestation'] };
}

async function importMesh(args: Record<string, unknown>, ctx: StudioToolContext): Promise<McpToolResult> {
  const shading = shadingOf(args.shading);
  const sources = ['meshRelPath', 'objText', 'glbBase64', 'vaultPreset'].filter((k) => str(args[k]));
  if (sources.length > 1) return failure(`give one mesh source, not ${sources.join(' + ')}`);
  let mesh: ImportedMesh;
  if (str(args.meshRelPath)) mesh = loadMeshFile(args.meshRelPath as string, shading);
  else if (str(args.objText)) mesh = parseObjMesh(args.objText as string, { shading, name: 'imported_obj' });
  else if (str(args.glbBase64)) mesh = parseGlbMesh(base64ToBytes(args.glbBase64 as string), { shading, name: 'imported_glb' });
  else {
    const id = str(args.vaultPreset) ?? 'peony_bouquet';
    if (!VAULT_IDS.includes(id)) return failure(`vaultPreset must be one of ${VAULT_IDS.join(', ')}`);
    mesh = resolveVaultMesh(id, shading);
  }
  const png = renderTurntableContactSheet(importedMeshToBuffers(mesh));
  const sha256 = sha256Hex(png);
  const out = str(args.outRelPath);
  if (out && !/\.png$/i.test(out)) return failure('outRelPath must end in .png');
  const assetPath = out ?? `${mesh.name.replace(/[^A-Za-z0-9_-]/g, '_')}_turntable.png`;
  let saved_path: string | null = null;
  if (out) {
    saved_path = confine(resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT), out);
    mkdirSync(resolve(saved_path, '..'), { recursive: true });
    writeFileSync(saved_path, png);
  }
  const kernels = [`rig-core/${mesh.format === 'glb' ? 'parseGlbMesh' : mesh.format === 'obj' ? 'parseObjMesh' : 'normalizeImportedMesh'}`, 'pixel-renderer/rasterizeMeshTwoSidedGbuffer', 'pixel-renderer/shadeGbufferWithOverride'];
  const receipt = provenance(`sakugra-mesh-${mesh.name}`, PANELS.map((p) => p.cart), kernels, [{ path: assetPath, bytes: png.byteLength, sha256, dimensions: [SHEET_W, SHEET_H], format: 'png' }]);
  const { name, format, vertexCount, triangleCount, bounds } = mesh;
  const structured = { kind: 'mesh_import', ok: true, name, subject: name, format, vertexCount, triangleCount, bounds, shading: shading ?? 'smooth', sha256, saved_path, receipt };
  const text = `Mesh ${name} (${format}): ${vertexCount.toLocaleString('en-US')} verts, ${triangleCount.toLocaleString('en-US')} tris · contact sheet ${SHEET_W}x${SHEET_H} sha256 ${sha256} · 0 AI pixels`;
  return { content: [{ type: 'text', text }, { type: 'image', mimeType: 'image/png', data: Buffer.from(png).toString('base64') }], structured };
}

/** What the showcase master needs to know about a clip. */
export interface ShowcaseAudioClip {
  slug: string;
  title?: string;
  width: number;
  height: number;
  fps: number;
  durationSec: number;
}

/** S0-S5 cues: wind / servo / escapement build, a dry snap at ~72%, then glass + arc + sub 30 ms later, crystal settle. */
export function buildShowcaseAudioDoc(clip: ShowcaseAudioClip): CinemaSceneDoc {
  const D = clip.durationSec;
  const hit = +(D * 0.72).toFixed(3), vac = Math.min(0.16, hit * 0.25), pre = hit - vac;
  const r3 = (v: number): number => +v.toFixed(3);
  // the dry snap rings alone for 30 ms (crest), then glass, arc and sub land under it
  const body = r3(Math.min(D - 0.05, hit + 0.03));
  const ticks = Math.max(2, Math.floor(pre * 2.5));
  const cues: FoleyCueSpec[] = [
    { id: 'p_wind_rise', kind: 'mountain_altitude_wind', startSec: 0, durationSec: r3(Math.max(0.05, pre - 0.02)), gainDb: -19, pan: -0.25 },
    { id: 'p_servo', kind: 'microwave_dish_servo', startSec: r3(D * 0.08), durationSec: r3(Math.max(0.05, pre * 0.6)), gainDb: -17, pan: 0.35 },
    { id: 'p_shards_early', kind: 'crystal_shards_settle', startSec: r3(D * 0.3), gainDb: -20, pan: -0.4 },
    ...Array.from({ length: ticks }, (_, i): FoleyCueSpec => ({ id: `p_tick_${i}`, kind: 'watch_escapement_tick', startSec: r3((i * pre * 0.9) / ticks), gainDb: -14 + (6 * i) / ticks, pan: i % 2 ? 0.3 : -0.3, space: 'tight_chronograph_booth' })),
    { id: 'p_hit_glass', kind: 'glass_shatter_heavy', startSec: body, gainDb: -1, pan: 0.05 },
    { id: 'p_hit_snap', kind: 'watch_escapement_tick', startSec: hit, gainDb: 4, pan: 0, space: 'tight_chronograph_booth' },
    { id: 'p_hit_arc', kind: 'high_voltage_arc', startSec: body, durationSec: r3(Math.min(0.5, D - hit)), gainDb: -8, pan: -0.15 },
    { id: 'p_hit_sub', kind: 'sub_braam_drop', startSec: body, gainDb: -9, pan: 0 },
    { id: 'p_settle', kind: 'crystal_shards_settle', startSec: r3(Math.min(D - 0.05, hit + 0.22)), gainDb: -8, pan: 0.2 },
    { id: 'p_wind_tail', kind: 'mountain_altitude_wind', startSec: r3(Math.min(D - 0.05, hit + 0.12)), durationSec: r3(Math.max(0.05, D - hit - 0.12)), gainDb: -11, pan: 0.25 },
  ];
  const slug = clip.slug.toLowerCase().replace(/[^a-z0-9_]/g, '_');
  const cinema: CinemaSceneDoc = {
    ...createSakugraBrandIdentCinemaDoc({ slug: /^[a-z0-9]/.test(slug) ? slug : `p${slug}` }),
    title: `${clip.title || clip.slug} (portal foley)`,
    fps: Math.min(120, Math.max(24, clip.fps)),
    duration: D,
    aspect: clip.width < clip.height ? '9:16' : clip.width > clip.height ? '16:9' : '1:1',
    acousticSpace: 'vast_sanctuary',
    timeWarp: [{ t: 0, simTime: 0 }, { t: D, simTime: D }],
    foleyCues: cues,
  };
  assertValid(CinemaSceneDoc, cinema, 'showcase audio CinemaSceneDoc');
  return cinema;
}

/** Cues -> 150 Hz mono-maker, build ducked ~17 dB (LRA), 120 ms vacuum, wide 9 kHz air bed -> -14 LUFS / -1 dBTP. */
export function masterShowcaseAudio(clip: ShowcaseAudioClip): MasteredCinemaAudio {
  const cinema = buildShowcaseAudioDoc(clip);
  const raw = renderAndMasterCinemaAudio(cinema, { repoRoot: REPO_ROOT });
  const sr = raw.sampleRate, N = raw.left.length;
  const hitCue = cinema.foleyCues.find((c) => c.id === 'p_hit_snap')!;
  const hit = Math.round(hitCue.startSec * sr), vac0 = Math.max(0, hit - Math.round(Math.min(0.12, hitCue.startSec * 0.25) * sr)), fade = Math.round(0.003 * sr);
  const hp = (x: Float32Array, hz: number): Float32Array => new CytomicSvf({ mode: 'hp', sampleRate: sr, smoothMs: 0 }).processBuffer(x, hz);
  const side = hp(hp(hp(Float32Array.from(raw.left, (l, i) => (l - raw.right[i]) / 2), 150), 150), 150);
  // body forward, glassy top tamed: the mid carries the weight, the air bed carries the width
  const eq = (x: Float32Array, mode: 'bell' | 'highshelf', hz: number, gainDb: number): Float32Array => new CytomicSvf({ mode, sampleRate: sr, q: 0.6, gainDb, smoothMs: 0 }).processBuffer(x, hz);
  const mid = eq(eq(Float32Array.from(raw.left, (l, i) => (l + raw.right[i]) / 2), 'bell', 700, 5), 'highshelf', 3000, -4);
  const rng = new Xoshiro128(parseInt(sha256Hex(new TextEncoder().encode(clip.slug)).slice(0, 8), 16));
  const noise = (): Float32Array => hp(hp(Float32Array.from({ length: N }, () => rng.nextFloat() * 2 - 1), 9000), 9000);
  const airL = noise(), airR = noise();
  const left = new Float32Array(N), right = new Float32Array(N);
  for (let i = 0; i < N; i++) {
    const m = mid[i];
    // build at -11 dB, 3 ms cut into the vacuum, full level from the hit on
    const g = i >= hit ? 1 : i >= vac0 ? 0 : 0.14 * Math.min(1, (vac0 - i) / fade);
    const air = i >= hit ? 0.06 : i >= vac0 ? 0 : 0.02;
    left[i] = (m + side[i]) * g + airL[i] * air;
    right[i] = (m - side[i]) * g + airR[i] * air;
  }
  return masterCueList({ cues: [], durationSec: clip.durationSec, sampleRate: sr, musicBed: { left, right }, targetLufs: -14, ceilingDbTp: -1 });
}

/** Dispatch for the plugin server. */
export async function runMeshImportMcpTool(name: string, args: Record<string, unknown>, ctx: StudioToolContext): Promise<McpToolResult> {
  try {
    if (name === 'sakugra_import_mesh') return await importMesh(args, ctx);
    return failure(`unknown mesh tool ${name}`);
  } catch (e) {
    return failure((e as Error).message ?? String(e));
  }
}
