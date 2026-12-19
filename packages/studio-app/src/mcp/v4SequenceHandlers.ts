/** Sakugra v4.1 Multi-Shot Cinema Sequencer MCP Director Handlers (routed from existing 16-tool surface). */
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CINEMA_SEQUENCE_SCHEMA_VERSION, VIDEO_FPS, buildCinemaTimelineSummary, clamp,
  drawVectorTextRgba, encodePng, sha256Hex, validateCinemaSequenceDoc,
  type CinemaAudioCompilerFn, type CinemaAudioHitMarker, type CinemaSequenceDoc,
  type CinemaSequenceShot, type CinemaSequenceTimelineSummary, type CinemaShotRendererFn,
  type CinemaTransitionKind, type CinemaTransitionSpec, type CinemaVerticalCutdownSpec,
} from '@sakugra/contracts';
import {
  exportCinemaSequence, pickShotHeroFrame, renderSequenceContactSheet, renderSequenceMicroburst,
  resolveDefaultAudioCompiler, resolveDefaultShotRenderer, shadowMaskToRgba,
} from '../film/cinemaSequenceExport.ts';
import type { HumanSession } from '../humanSessionStore.ts';
import { makeError, type McpToolResult, type ToolCallContext } from '../mcpToolsSpec.ts';
import { DEFAULT_EXPORT_ROOT } from '../server/proc.ts';
import { emitSessionEvent, registerSessionMedia } from './sessionRuntime.ts';
import { okWithImages, safeWorkspaceFile } from './v4RenderInspectAudio.ts';

export const SEQUENCE_SCENE_ACTIONS = ['init_sequence', 'upsert_shot', 'set_transition', 'add_hit_marker', 'get_sequence'] as const;
export const SEQUENCE_RENDER_ACTIONS = ['render_contact_sheet', 'render_microburst', 'sequence_frame', 'sequence_pass_peel'] as const;
export const SEQUENCE_AUDIO_ACTIONS = ['compile_sequence_audio'] as const;

const S_ACT: ReadonlySet<string> = new Set(SEQUENCE_SCENE_ACTIONS);
const R_ACT: ReadonlySet<string> = new Set(SEQUENCE_RENDER_ACTIONS);
const A_ACT: ReadonlySet<string> = new Set(SEQUENCE_AUDIO_ACTIONS);
export const isSequenceSceneAction = (a: string): boolean => S_ACT.has(a);
export const isSequenceRenderAction = (a: string): boolean => R_ACT.has(a);
export const isSequenceAudioAction = (a: string): boolean => A_ACT.has(a);

export const SEQUENCE_SCENE_SCHEMA_PROPS: Record<string, unknown> = {
  sequence: { type: 'object', description: 'CinemaSequenceDoc for init_sequence.' },
  shot: { type: 'object', description: 'CinemaSequenceShot for upsert_shot.' },
  shotId: { type: 'string', description: 'Target shot id for upsert_shot or set_transition.' },
  transition: { type: ['object', 'string'], description: 'CinemaTransitionSpec or kind for set_transition.' },
  hitMarker: { type: 'object', description: 'CinemaAudioHitMarker for add_hit_marker.' },
};
export const SEQUENCE_RENDER_SCHEMA_PROPS: Record<string, unknown> = {
  sequence: { type: 'object', description: 'Optional CinemaSequenceDoc override.' },
  take: { type: 'string', enum: ['A', 'B'], description: 'Sequence take A or B.' },
  shotId: { type: 'string', description: 'Optional shot id for sequence_frame / sequence_pass_peel.' },
};
export const SEQUENCE_AUDIO_SCHEMA_PROPS: Record<string, unknown> = {
  sequence: { type: 'object', description: 'Optional CinemaSequenceDoc override.' },
  outDir: { type: 'string', description: 'Optional output directory for compiled sequence WAV + Gate 9 plate.' },
};
export interface SequenceHandlerDeps { renderFrame?: CinemaShotRendererFn; compileAudio?: CinemaAudioCompilerFn; }

const slugify = (raw: string, fb: string) => raw.toLowerCase().replace(/[^a-z0-9_-]+/g, '-').replace(/^[-_]+|[-_]+$/g, '').slice(0, 64) || fb;
const num = (v: unknown): number | undefined => (typeof v === 'number' ? v : undefined);
const str = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const reg = (sid: string, tool: string, passName: string, label: string, bytes: Uint8Array, mimeType = 'image/png', width?: number, height?: number) =>
  registerSessionMedia(sid, { tool, mimeType, bytes, passName, label, width, height });

function emitTimeline(session: HumanSession, tool: string, timeline: CinemaSequenceTimelineSummary, message: string, extra?: { mediaId?: string; mediaKind?: string; passName?: string }): void {
  emitSessionEvent(session.id, {
    type: 'tool_progress', tool, phase: 'timeline_updated', progressPct: 100, message, ...extra,
    metrics: { shotCount: timeline.shots.length, durationFrames: timeline.durationFrames, bpm: timeline.bpm, climaxDropFrame: timeline.climaxDropFrame, ai_generated_pixels: 0 },
    timeline,
  } as Parameters<typeof emitSessionEvent>[1]);
}

function normalizeSeq(raw: Record<string, unknown>, sid: string): CinemaSequenceDoc {
  const id = str(raw.id) ?? `seq_${slugify(sid, 'default')}`, title = str(raw.title) ?? 'Sakugra Cinema Sequence', slug = str(raw.slug) ?? slugify(title, id);
  const width = Math.round(num(raw.width) ?? 1920), height = Math.round(num(raw.height) ?? 1080);
  const aspect: CinemaSequenceDoc['aspect'] = raw.aspect === '9:16' || raw.aspect === '1:1' || raw.aspect === '16:9' ? raw.aspect : width < height ? '9:16' : width === height ? '1:1' : '16:9';
  const shots: CinemaSequenceShot[] = Array.isArray(raw.shots) && raw.shots.length > 0 ? (raw.shots as CinemaSequenceShot[]) : [{
    id: 'shot_01', label: 'Opening Shot', fromFrame: 0, toFrame: Math.max(1, Math.round(num(raw.durationFrames) ?? 120)) - 1,
    source: { backend: 'unified_scene', scene: { schema: 'sakugra.scene/4.0', id: `${id}_s1` } }, cartridgeId: 'B06', transition: { kind: 'HARD_CUT' },
  }];
  const durationFrames = Math.round(num(raw.durationFrames) ?? (shots[shots.length - 1].toFrame + 1));
  const rb = (raw.soundBrief && typeof raw.soundBrief === 'object' ? raw.soundBrief : {}) as Record<string, unknown>;
  const rg = (raw.beatGrid && typeof raw.beatGrid === 'object' ? raw.beatGrid : {}) as Record<string, unknown>;
  const climax = Math.round(num(rb.climaxDropFrame) ?? num(rg.climaxDropFrame) ?? clamp(Math.round(durationFrames * 0.7), 0, durationFrames - 1));
  const soundBrief: CinemaSequenceDoc['soundBrief'] = {
    emotionalArc: typeof rb.emotionalArc === 'string' ? rb.emotionalArc : 'silence coils then luminous print locks',
    heroSounds: Array.isArray(rb.heroSounds) ? (rb.heroSounds as CinemaSequenceDoc['soundBrief']['heroSounds']) : [{ name: 'Sub Drop', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'climax sub' }, { name: 'Impact Body', vaultAssetId: 'audio.foley.landing_thump', role: 'impact body' }],
    climaxDropFrame: climax, sonicCartridgeId: typeof rb.sonicCartridgeId === 'string' ? rb.sonicCartridgeId : 'S-D1',
    accentSonicCartridgeId: str(rb.accentSonicCartridgeId),
    gate9Profile: (typeof rb.gate9Profile === 'string' ? rb.gate9Profile : 'cinematic_impact') as CinemaSequenceDoc['soundBrief']['gate9Profile'],
    pullSheetSpecs: Array.isArray(rb.pullSheetSpecs) ? (rb.pullSheetSpecs as CinemaSequenceDoc['soundBrief']['pullSheetSpecs']) : [{ need: 'impact:sub_drop' }, { need: 'foley:landing_thump' }, { need: 'foley:brush_swatter' }, { need: 'ir:stone_room' }],
  };
  const beatGrid: CinemaSequenceDoc['beatGrid'] = {
    bpm: num(rg.bpm) ?? 120, timeSigNumerator: num(rg.timeSigNumerator) ?? 4, timeSigDenominator: num(rg.timeSigDenominator),
    offsetFrames: num(rg.offsetFrames), climaxDropFrame: Math.round(num(rg.climaxDropFrame) ?? soundBrief.climaxDropFrame),
    beatFrames: Array.isArray(rg.beatFrames) ? (rg.beatFrames as number[]) : undefined, barFrames: Array.isArray(rg.barFrames) ? (rg.barFrames as number[]) : undefined,
  };
  const hitMarkers: CinemaSequenceDoc['hitMarkers'] = Array.isArray(raw.hitMarkers) ? (raw.hitMarkers as CinemaAudioHitMarker[]) : [{ id: 'hm_climax', frame: climax, kind: 'hero_impact', vacuumMs: 120, communicates: 'hero climax locks with weight' }];
  return {
    schema_version: (str(raw.schema_version) ?? CINEMA_SEQUENCE_SCHEMA_VERSION) as typeof CINEMA_SEQUENCE_SCHEMA_VERSION,
    id, slug, title, seed: Math.round(num(raw.seed) ?? 4242), fps: (num(raw.fps) ?? VIDEO_FPS) as typeof VIDEO_FPS,
    width, height, durationFrames, aspect, soundBrief, beatGrid, shots, hitMarkers,
    verticalCutdown: raw.verticalCutdown && typeof raw.verticalCutdown === 'object' ? (raw.verticalCutdown as CinemaVerticalCutdownSpec) : undefined,
    audioStems: Array.isArray(raw.audioStems) ? (raw.audioStems as CinemaSequenceDoc['audioStems']) : undefined,
    audioBridges: Array.isArray(raw.audioBridges) ? (raw.audioBridges as CinemaSequenceDoc['audioBridges']) : undefined,
    signalCoupling: Array.isArray(raw.signalCoupling) ? (raw.signalCoupling as CinemaSequenceDoc['signalCoupling']) : undefined,
  };
}

function previewDims(doc: CinemaSequenceDoc, reqW?: unknown, reqH?: unknown, maxW = 480): [number, number] {
  const w = Math.max(64, Math.min(1920, Math.round(num(reqW) ?? Math.min(maxW, doc.width))) & ~1);
  const h = Math.max(64, Math.min(1920, Math.round(num(reqH) ?? ((w * doc.height) / Math.max(1, doc.width)))) & ~1);
  return [w, h];
}

function composePeel2x2(tiles: readonly { rgba: Uint8Array; width: number; height: number; label: string }[]) {
  const tw = tiles[0].width, th = tiles[0].height, pad = 6, hdr = 18, W = 2 * tw + 3 * pad, H = 2 * (th + hdr) + 3 * pad, rgba = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) { rgba[i * 4] = 20; rgba[i * 4 + 1] = 19; rgba[i * 4 + 2] = 17; rgba[i * 4 + 3] = 255; }
  tiles.forEach((t, idx) => {
    const ox = pad + (idx % 2) * (tw + pad), oy = pad + Math.floor(idx / 2) * (th + hdr + pad);
    drawVectorTextRgba(rgba, W, H, ox + 2, oy + 3, t.label, [247, 243, 234], { capHeightPx: 10, weightFrac: 0.14, trackingFrac: 0.12 });
    for (let y = 0; y < th; y++) rgba.set(t.rgba.subarray(y * tw * 4, (y + 1) * tw * 4), ((oy + hdr + y) * W + ox) * 4);
  });
  return encodePng(W, H, rgba);
}

/** Handle `sakugra_scene` cinema sequence CRUD actions. */
export async function handleSequenceSceneAction(session: HumanSession, action: string, args: Record<string, unknown>, deps: SequenceHandlerDeps = {}): Promise<McpToolResult> {
  const sid = session.id;
  if (action === 'get_sequence') {
    const doc = session.cinemaSequence ?? null;
    return okWithImages(doc ? `Active sequence "${doc.id}" (${doc.shots.length} shots, ${doc.durationFrames}f @ ${doc.fps}fps).` : `No active cinemaSequence in "${sid}".`, { kind: 'sequence_get', ok: true, sessionId: sid, sequence: doc, timeline: doc ? buildCinemaTimelineSummary(doc) : null, hasAudio: Boolean(session.cinemaSequenceAudio), ai_generated_pixels: 0 });
  }
  if (action === 'init_sequence') {
    const doc = normalizeSeq((args.sequence && typeof args.sequence === 'object' ? args.sequence : {}) as Record<string, unknown>, sid), v = validateCinemaSequenceDoc(doc);
    if (!v.ok) return makeError(`init_sequence validation failed: ${v.errors.join('; ')}`);
    session.cinemaSequence = doc; session.cinemaSequenceAudio = undefined; session.idea = doc.title;
    const timeline = buildCinemaTimelineSummary(doc), pngs: Uint8Array[] = [];
    let pngSha: string | undefined, mediaId: string | undefined;
    if (args.renderPreview !== false) {
      const [pw, ph] = previewDims(doc, undefined, undefined, 360), p = await (deps.renderFrame ?? (await resolveDefaultShotRenderer()))(doc, 0, { width: pw, height: ph, capturePasses: false });
      const png = encodePng(p.width, p.height, p.finalRgba); pngSha = sha256Hex(png); pngs.push(png);
      mediaId = reg(sid, 'sakugra_scene', 'final', `${doc.title} F0 (${p.cartridgeCode})`, png, 'image/png', p.width, p.height).mediaId;
    }
    emitTimeline(session, 'sakugra_scene', timeline, `Initialized sequence "${doc.title}" (${doc.shots.length} shots, ${doc.durationFrames}f).`, mediaId ? { mediaId, mediaKind: 'image/png', passName: 'final' } : undefined);
    return okWithImages(`Initialized sequence "${doc.id}" (${doc.shots.length} shots, ${doc.durationFrames}f @ ${doc.fps}fps, 0 AI pixels).`, { kind: 'sequence_init', ok: true, sessionId: sid, sequence: doc, timeline, validation: v, png_sha256: pngSha, ai_generated_pixels: 0 }, pngs);
  }
  const cur = session.cinemaSequence;
  if (!cur) return makeError(`No active cinemaSequence for "${action}". Call sakugra_scene { action: "init_sequence" } first.`);

  if (action === 'upsert_shot') {
    if (!args.shot || typeof args.shot !== 'object') return makeError('upsert_shot requires shot object');
    const rs = args.shot as Record<string, unknown>, shotId = str(args.shotId) ?? str(rs.id) ?? `shot_${String(cur.shots.length + 1).padStart(2, '0')}`;
    const idx = cur.shots.findIndex((s) => s.id === shotId);
    let nextShots: CinemaSequenceShot[];
    if (idx >= 0) {
      nextShots = cur.shots.map((s, i) => (i === idx ? { ...s, ...(rs as Partial<CinemaSequenceShot>), id: shotId } : s));
    } else {
      const fromFrame = Math.round(num(rs.fromFrame) ?? ((cur.shots[cur.shots.length - 1]?.toFrame ?? -1) + 1));
      const toFrame = Math.round(num(rs.toFrame) ?? (fromFrame + Math.max(1, Math.round(num(rs.durationFrames) ?? 60)) - 1));
      nextShots = [...cur.shots, { ...(rs as Partial<CinemaSequenceShot>), id: shotId, fromFrame, toFrame, source: (rs.source as CinemaSequenceShot['source']) ?? { backend: 'unified_scene', scene: { schema: 'sakugra.scene/4.0', id: `${cur.id}_${shotId}` } }, cartridgeId: str(rs.cartridgeId) ?? 'B06', transition: (rs.transition as CinemaTransitionSpec) ?? { kind: 'HARD_CUT' } }];
    }
    const dur = nextShots[nextShots.length - 1].toFrame + 1;
    let climax = cur.soundBrief.climaxDropFrame;
    if (dur !== cur.durationFrames && (climax / Math.max(1, dur) < 0.6 || climax / Math.max(1, dur) > 0.85)) climax = clamp(Math.round(dur * 0.7), 0, dur - 1);
    const nextDoc: CinemaSequenceDoc = { ...cur, durationFrames: dur, shots: nextShots, soundBrief: { ...cur.soundBrief, climaxDropFrame: climax }, beatGrid: { ...cur.beatGrid, climaxDropFrame: climax }, hitMarkers: cur.hitMarkers.map((m) => (m.frame >= dur ? { ...m, frame: dur - 1 } : m)) };
    const v = validateCinemaSequenceDoc(nextDoc);
    if (!v.ok) return makeError(`upsert_shot validation failed: ${v.errors.join('; ')}`);
    session.cinemaSequence = nextDoc;
    const timeline = buildCinemaTimelineSummary(nextDoc);
    emitTimeline(session, 'sakugra_scene', timeline, `Upserted shot "${shotId}" (${nextDoc.shots.length} shots, ${dur}f).`);
    return okWithImages(`Upserted shot "${shotId}" in "${nextDoc.id}" (${nextDoc.shots.length} shots, ${dur}f, 0 AI pixels).`, { kind: 'sequence_upsert_shot', ok: true, sessionId: sid, shotId, shotCount: nextDoc.shots.length, durationFrames: dur, sequence: nextDoc, timeline, validation: v, ai_generated_pixels: 0 });
  }

  if (action === 'set_transition') {
    const shotId = str(args.shotId) ?? '', idx = shotId ? cur.shots.findIndex((s) => s.id === shotId) : -1;
    if (idx < 0) return makeError(`Shot "${shotId}" not found in sequence "${cur.id}"`);
    const transition: CinemaTransitionSpec = typeof args.transition === 'string' ? { kind: args.transition as CinemaTransitionKind } : (args.transition && typeof args.transition === 'object' ? (args.transition as CinemaTransitionSpec) : { kind: 'HARD_CUT' });
    const nextDoc: CinemaSequenceDoc = { ...cur, shots: cur.shots.map((s, i) => (i === idx ? { ...s, transition } : s)) }, v = validateCinemaSequenceDoc(nextDoc);
    if (!v.ok) return makeError(`set_transition validation failed: ${v.errors.join('; ')}`);
    session.cinemaSequence = nextDoc;
    const timeline = buildCinemaTimelineSummary(nextDoc);
    emitTimeline(session, 'sakugra_scene', timeline, `Updated transition on "${shotId}" -> ${transition.kind}.`);
    return okWithImages(`Set transition on "${shotId}" to ${transition.kind}.`, { kind: 'sequence_set_transition', ok: true, sessionId: sid, shotId, transition, timeline, validation: v, ai_generated_pixels: 0 });
  }

  if (action === 'add_hit_marker') {
    if (!args.hitMarker || typeof args.hitMarker !== 'object') return makeError('add_hit_marker requires hitMarker object');
    const rm = args.hitMarker as Record<string, unknown>, frame = Math.round(num(rm.frame) ?? cur.beatGrid.climaxDropFrame);
    const kind = (str(rm.kind) ?? 'hero_impact') as CinemaAudioHitMarker['kind'], id = str(rm.id) ?? `hm_${frame}_${kind}`;
    const marker: CinemaAudioHitMarker = { ...(rm as unknown as CinemaAudioHitMarker), id, frame, kind };
    const hitMarkers = [...cur.hitMarkers.filter((m) => m.id !== id), marker].sort((a, b) => a.frame - b.frame);
    const nextDoc: CinemaSequenceDoc = { ...cur, hitMarkers }, v = validateCinemaSequenceDoc(nextDoc);
    if (!v.ok) return makeError(`add_hit_marker validation failed: ${v.errors.join('; ')}`);
    session.cinemaSequence = nextDoc;
    const timeline = buildCinemaTimelineSummary(nextDoc);
    emitTimeline(session, 'sakugra_scene', timeline, `Added hit marker "${id}" (${kind} @ F${frame}).`);
    return okWithImages(`Added hit marker "${id}" (${kind} @ F${frame}).`, { kind: 'sequence_add_hit_marker', ok: true, sessionId: sid, hitMarker: marker, hitMarkerCount: hitMarkers.length, timeline, validation: v, ai_generated_pixels: 0 });
  }
  return makeError(`Unknown sequence scene action "${action}"`);
}

/** Handle `sakugra_render` cinema sequence preview actions. */
export async function handleSequenceRenderAction(session: HumanSession, action: string, args: Record<string, unknown>, deps: SequenceHandlerDeps = {}): Promise<McpToolResult> {
  const sid = session.id, doc = (args.sequence && typeof args.sequence === 'object' ? args.sequence : session.cinemaSequence) as CinemaSequenceDoc | undefined;
  if (!doc) return makeError(`No active cinemaSequence for "${action}". Call sakugra_scene { action: "init_sequence" } first.`);
  const v = validateCinemaSequenceDoc(doc);
  if (!v.ok) return makeError(`Invalid cinemaSequence: ${v.errors.join('; ')}`);
  const take: 'A' | 'B' = args.take === 'B' ? 'B' : 'A', envelopes = session.cinemaSequenceAudio?.envelopes, timeline = buildCinemaTimelineSummary(doc);
  const renderFn = deps.renderFrame ?? (await resolveDefaultShotRenderer());

  if (action === 'render_contact_sheet') {
    const res = await renderSequenceContactSheet({ doc, tileWidth: num(args.width) ? Math.min(360, num(args.width)!) : undefined, tileHeight: num(args.height) ? Math.min(360, num(args.height)!) : undefined, take, audioEnvelopes: envelopes, renderFrame: renderFn });
    const media = reg(sid, 'sakugra_render', 'contact_sheet', `Contact Sheet (${doc.shots.length} shots)`, res.png, 'image/png', res.width, res.height);
    emitTimeline(session, 'sakugra_render', timeline, `Rendered sequence contact sheet (${res.tiles.length} shots).`, { mediaId: media.mediaId, mediaKind: 'image/png', passName: 'contact_sheet' });
    return okWithImages(`Rendered contact sheet (${res.tiles.length} shots, ${res.width}x${res.height}, 0 AI pixels).`, { kind: 'sequence_contact_sheet', ok: true, sessionId: sid, width: res.width, height: res.height, png_sha256: res.sha256, tiles: res.tiles, mediaId: media.mediaId, timeline, ai_generated_pixels: 0 }, [res.png]);
  }
  if (action === 'render_microburst') {
    const res = await renderSequenceMicroburst({ doc, frame: num(args.frame), frames: Array.isArray(args.frames) ? (args.frames as number[]) : undefined, count: num(args.count) ?? 12, tileWidth: num(args.width) ? Math.min(320, num(args.width)!) : undefined, tileHeight: num(args.height) ? Math.min(320, num(args.height)!) : undefined, take, audioEnvelopes: envelopes, renderFrame: renderFn });
    const media = reg(sid, 'sakugra_render', 'microburst', '12f Microburst', res.png, 'image/png', res.width, res.height);
    emitTimeline(session, 'sakugra_render', timeline, `Rendered ${res.frames.length}f sequence microburst.`, { mediaId: media.mediaId, mediaKind: 'image/png', passName: 'microburst' });
    return okWithImages(`Rendered ${res.frames.length}-frame microburst (${res.distinctFrames} distinct, ${res.width}x${res.height}, 0 AI pixels).`, { kind: 'sequence_microburst', ok: true, sessionId: sid, width: res.width, height: res.height, frames: res.frames, distinctFrames: res.distinctFrames, png_sha256: res.sha256, mediaId: media.mediaId, timeline, ai_generated_pixels: 0 }, [res.png]);
  }

  const targetShot = str(args.shotId) ? doc.shots.find((s) => s.id === str(args.shotId)) : undefined;
  const frame = clamp(Math.round(num(args.frame) ?? (targetShot ? pickShotHeroFrame(targetShot) : 0)), 0, Math.max(0, doc.durationFrames - 1));
  const [w, h] = previewDims(doc, args.width, args.height, 720);

  if (action === 'sequence_frame') {
    const p = await renderFn(doc, frame, { width: w, height: h, take, audioEnvelopes: envelopes, capturePasses: false }), png = encodePng(p.width, p.height, p.finalRgba), passName = take === 'B' ? 'take_b' : 'final';
    const media = reg(sid, 'sakugra_render', passName, `${p.shotId} F${frame} [${p.cartridgeCode}]`, png, 'image/png', p.width, p.height);
    emitTimeline(session, 'sakugra_render', timeline, `Rendered F${frame} (${p.shotId}, ${p.cartridgeCode}).`, { mediaId: media.mediaId, mediaKind: 'image/png', passName });
    return okWithImages(`Rendered sequence F${frame} (${p.shotId}, ${p.backend}, ${p.cartridgeCode}, ${p.width}x${p.height}, 0 AI pixels).`, { kind: 'sequence_frame', ok: true, sessionId: sid, frame, shotId: p.shotId, shotIndex: p.shotIndex, backend: p.backend, cartridgeId: p.cartridgeId, cartridgeCode: p.cartridgeCode, shotMerkleHash: p.shotMerkleHash, width: p.width, height: p.height, png_sha256: sha256Hex(png), mediaId: media.mediaId, timeline, ai_generated_pixels: 0 }, [png]);
  }
  if (action === 'sequence_pass_peel') {
    const p = await renderFn(doc, frame, { width: w, height: h, take, audioEnvelopes: envelopes, capturePasses: true });
    const passes: [string, string, Uint8Array][] = [['base_tone', 'BASE TONE', p.baseToneRgba], ['normal', 'NORMAL', p.normalRgba], ['shadow', 'SHADOW', shadowMaskToRgba(p.shadowMask, p.width, p.height)], ['print', `PRINT ${p.cartridgeCode}`, p.finalRgba]];
    const passRefs = passes.map(([pn, label, buf]) => { const ref = reg(sid, 'sakugra_render', pn, label, encodePng(p.width, p.height, buf), 'image/png', p.width, p.height); return { passName: pn, mediaId: ref.mediaId, sha256: ref.sha256 }; });
    const finalRef = reg(sid, 'sakugra_render', 'final', `FINAL ${p.cartridgeCode}`, encodePng(p.width, p.height, p.finalRgba), 'image/png', p.width, p.height);
    const platePng = composePeel2x2(passes.map(([, label, rgba]) => ({ rgba, width: p.width, height: p.height, label })));
    emitTimeline(session, 'sakugra_render', timeline, `Streamed 4 AOV passes for ${p.shotId} F${frame}.`, { mediaId: finalRef.mediaId, mediaKind: 'image/png', passName: 'final' });
    return okWithImages(`Streamed pass peel (Base Tone, Normal, Shadow, Print) for ${p.shotId} F${frame} (0 AI pixels).`, { kind: 'sequence_pass_peel', ok: true, sessionId: sid, frame, shotId: p.shotId, cartridgeId: p.cartridgeId, cartridgeCode: p.cartridgeCode, passes: passRefs, finalMediaId: finalRef.mediaId, timeline, ai_generated_pixels: 0 }, [platePng]);
  }
  return makeError(`Unknown sequence render action "${action}"`);
}

/** Handle `sakugra_audio { action: 'compile_sequence_audio' }`. */
export async function handleSequenceAudioAction(session: HumanSession, args: Record<string, unknown>, ctx: ToolCallContext, deps: SequenceHandlerDeps = {}): Promise<McpToolResult> {
  const sid = session.id, doc = (args.sequence && typeof args.sequence === 'object' ? args.sequence : session.cinemaSequence) as CinemaSequenceDoc | undefined;
  if (!doc) return makeError('No active cinemaSequence for compile_sequence_audio. Call sakugra_scene { action: "init_sequence" } first.');
  const v = validateCinemaSequenceDoc(doc);
  if (!v.ok) return makeError(`Invalid cinemaSequence: ${v.errors.join('; ')}`);
  const defOut = join(resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT), '_sequence', slugify(doc.slug || doc.id, 'seq'), 'audio');
  const outDir = typeof args.outDir === 'string' ? (safeWorkspaceFile(args.outDir, ctx) ?? defOut) : defOut;
  const audio = await (deps.compileAudio ?? (await resolveDefaultAudioCompiler()))(doc, { outDir, generateSightPlate: true });
  session.cinemaSequenceAudio = { wavPath: audio.wavPath, sightPlatePath: audio.sightPlatePath, pcmSha256: audio.pcmSha256, gate9Pass: audio.gate9Pass, envelopes: audio.envelopes };
  let sightPlateMediaId: string | undefined, wavMediaId: string | undefined, platePng: Uint8Array | undefined;
  if (audio.sightPlatePath && existsSync(audio.sightPlatePath)) {
    platePng = new Uint8Array(readFileSync(audio.sightPlatePath));
    sightPlateMediaId = reg(sid, 'sakugra_audio', 'gate9_plate', 'Gate 9 Sight Plate', platePng, 'image/png', 1600, 1120).mediaId;
  }
  if (existsSync(audio.wavPath)) {
    const wb = new Uint8Array(readFileSync(audio.wavPath));
    if (wb.byteLength <= 6 * 1024 * 1024) wavMediaId = reg(sid, 'sakugra_audio', 'audio_preview', `Sequence Audio (${doc.beatGrid.bpm} BPM)`, wb, 'audio/wav').mediaId;
  }
  const timeline = buildCinemaTimelineSummary(doc, { sightPlateMediaId, wavMediaId });
  emitTimeline(session, 'sakugra_audio', timeline, `Compiled sequence audio (${audio.integratedLufs.toFixed(1)} LUFS, Gate 9=${audio.gate9Pass ? 'PASS' : 'WARN'}).`, sightPlateMediaId ? { mediaId: sightPlateMediaId, mediaKind: 'image/png', passName: 'gate9_plate' } : undefined);
  return okWithImages(`Compiled 48 kHz sequence audio -> ${audio.wavPath} (${audio.integratedLufs.toFixed(1)} LUFS, ${audio.truePeakDbTp.toFixed(2)} dBTP, Gate 9=${audio.gate9Pass ? 'PASS' : 'FAIL'}, 0 AI samples).`, {
    kind: 'sequence_audio', ok: true, sessionId: sid, wavPath: audio.wavPath, wavSha256: audio.wavSha256, pcmSha256: audio.pcmSha256, sightPlatePath: audio.sightPlatePath,
    sightPlateMediaId, wavMediaId, integratedLufs: audio.integratedLufs, truePeakDbTp: audio.truePeakDbTp, lraLu: audio.lraLu, gate9Pass: audio.gate9Pass,
    gate9Failures: audio.gate9Failures, pullSheetOk: audio.pullSheetOk, stagingPct: audio.stagingPct, envelopeFrames: audio.envelopes.totalFrames, timeline, ai_generated_samples: 0,
  }, platePng ? [platePng] : []);
}

/** Handle `sakugra_export { format: 'export_sequence' }`. */
export async function handleExportSequenceMcp(session: HumanSession, args: Record<string, unknown>, ctx: ToolCallContext, deps: SequenceHandlerDeps = {}): Promise<McpToolResult> {
  const sid = session.id, doc = (args.sequence && typeof args.sequence === 'object' ? args.sequence : session.cinemaSequence) as CinemaSequenceDoc | undefined;
  if (!doc) return makeError('No active cinemaSequence for export_sequence. Call sakugra_scene { action: "init_sequence" } first.');
  const slug = slugify(str(args.name) ?? (doc.slug || doc.id), 'sequence');
  const outDir = join(resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT), '_sequence', slug);
  const res = await exportCinemaSequence({
    doc, outDir, width: num(args.width), height: num(args.height), workers: num(args.workers),
    verticalCutdown: args.verticalCutdown === true || (args.verticalCutdown && typeof args.verticalCutdown === 'object') ? (args.verticalCutdown as boolean | Partial<CinemaVerticalCutdownSpec>) : undefined,
    renderContactSheet: true, renderMicroburst: true, renderExplodedProofPack: args.explodedProofPack === true, exactCpuProof: args.exactCpuProof === true,
    renderFrame: deps.renderFrame, compileAudio: deps.compileAudio,
    onProgress: (ev) => emitSessionEvent(sid, { type: 'tool_progress', tool: 'sakugra_export', phase: ev.phase, progressPct: ev.progressPct, message: ev.message }),
  });
  const thumbs: Uint8Array[] = [];
  for (const [p, pn, lbl, keep] of [[res.contactSheetPath, 'contact_sheet', 'Export Contact Sheet', true], [res.microburstPath, 'microburst', 'Export 12f Microburst', false], [res.sightPlatePath, 'gate9_plate', 'Gate 9 Sight Plate', false]] as const) {
    if (p && existsSync(p)) { const b = new Uint8Array(readFileSync(p)); reg(sid, 'sakugra_export', pn, lbl, b); if (keep) thumbs.push(b); }
  }
  if (existsSync(res.masterMp4Path)) { const mp4 = new Uint8Array(readFileSync(res.masterMp4Path)); if (mp4.byteLength <= 6 * 1024 * 1024) reg(sid, 'sakugra_export', 'video_mp4', `Sequence Master MP4 (${res.frames}f)`, mp4, 'video/mp4'); }
  emitTimeline(session, 'sakugra_export', res.timeline, `Exported sequence MP4 (${res.width}x${res.height}, ${res.frames}f, ok=${res.ok}).`);
  return okWithImages(`Exported CinemaSequence "${doc.id}" (${res.width}x${res.height} @ ${res.fps}fps, ${res.frames}f) -> ${res.masterMp4Path}${res.verticalMp4Path ? ` + 9:16 ${res.verticalMp4Path}` : ''}. Zero AI pixels/samples.`, { kind: 'export_sequence', format: 'export_sequence', sessionId: sid, path: res.masterMp4Path, ...res }, thumbs);
}
