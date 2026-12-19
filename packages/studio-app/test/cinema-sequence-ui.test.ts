/**
 * Slice 3 (`seq-ui`): Multi-Track NLE Cinema Timeline Dock verification suite.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { CINEMA_SEQUENCE_SCHEMA_VERSION, buildCinemaTimelineSummary, type CinemaSequenceDoc } from '@sakugra/contracts';
import { scanTextForLegalIssues } from '../src/legal/legalCompliance.ts';
import { renderSakugraMcpAppHtml } from '../src/mcpAppHtml.ts';
import { SAKUGRA_APP_CSS } from '../src/mcpAppStyles.ts';
import { extractTimelineSummary, formatCinemaTimecode, wireCinemaTimelineDock, type TimelineDockContext } from '../src/mcpApp/liveClientTimeline.ts';

const REPO = fileURLToPath(new URL('../../..', import.meta.url));
const STUDIO_SRC = join(REPO, 'packages/studio-app/src');
const BUILT_IIFE = join(REPO, 'packages/studio-app/out/mcp-app/liveClient.iife.js');

const sampleDoc = (): CinemaSequenceDoc => ({
  schema_version: CINEMA_SEQUENCE_SCHEMA_VERSION, id: 'seq_atelier_proof', slug: 'atelier-proof',
  title: 'Copperplate Resonance Reel', seed: 2026, fps: 60, width: 1280, height: 720, durationFrames: 600, aspect: '16:9',
  soundBrief: {
    emotionalArc: 'breath holds, blade cuts, bell blooms',
    heroSounds: [{ name: 'Sub Drop', vaultAssetId: 'audio.impacts.sub_drop_85_30', role: 'climax' }],
    climaxDropFrame: 420, sonicCartridgeId: 'S-B1',
    pullSheetSpecs: [{ need: 'impact:sub_drop' }, { need: 'ir:stone_room' }, { need: 'weapon:katana' }, { need: 'rig:shinobi' }],
  },
  beatGrid: { bpm: 120, timeSigNumerator: 4, timeSigDenominator: 4, climaxDropFrame: 420 },
  shots: [
    { id: 'shot_1', label: 'Opening Lantern', act: 'I', fromFrame: 0, toFrame: 119, source: { backend: 'unified_scene', scene: { id: 's1' } }, cartridgeId: 'E23', motionProfile: 'cinema_60fps', transition: { kind: 'HARD_CUT' } },
    { id: 'shot_2', label: 'Burin Slash', act: 'II', fromFrame: 120, toFrame: 239, source: { backend: 'eval_script', code: 'function buildFrame(){return sakugra.scene({});}' }, cartridgeId: 'B06', accentCartridgeIds: ['C15'], motionProfile: 'cinema_60fps', heroReveal: true, transition: { kind: 'WHIP_BLUR', durationFrames: 8 }, takeB: { cartridgeId: 'E21', detail: 72 } },
    { id: 'shot_3', label: 'AOV Depth Cut', act: 'III', fromFrame: 240, toFrame: 359, source: { backend: 'blender_aov', engine: 'BLENDER_EEVEE' }, cartridgeId: 'C15', motionProfile: 'cinema_60fps', transition: { kind: 'AOV_PEEL', durationFrames: 18 } },
    { id: 'shot_4', label: 'Cloth Reveal', act: 'IV', fromFrame: 360, toFrame: 479, source: { backend: 'rig_cloth', rigPreset: 'shadow_shinobi', clipId: 'slash_combo' }, cartridgeId: 'E25', motionProfile: 'cinema_60fps', heroReveal: true, transition: { kind: 'CARTRIDGE_MORPH', durationFrames: 14 } },
    { id: 'shot_5', label: 'Provenance Plate', act: 'V', fromFrame: 480, toFrame: 599, source: { backend: 'proof_plate', mode: 'provenance_plate', title: '0 AI Pixels' }, cartridgeId: 'B10', motionProfile: 'proof_still', transition: { kind: 'ASCII_LOCK', durationFrames: 8 } },
  ],
  hitMarkers: [
    { id: 'h1', frame: 380, kind: 'riser', communicates: 'inhale tension sweep into drop' },
    { id: 'h2', frame: 412, kind: 'silence_vacuum', vacuumMs: 120, communicates: '120ms negative-space silence before strike' },
    { id: 'h3', frame: 420, kind: 'hero_impact', communicates: 'four-layer crispy climax impact' },
  ],
  audioStems: [
    { id: 'st1', kind: 'vault_foley', vaultAssetId: 'audio.impacts.sub_drop_85_30', startFrame: 0, endFrame: 240 },
    { id: 'st2', kind: 'soundfont_midi', startFrame: 120, endFrame: 480 },
    { id: 'st3', kind: 'synth_score', startFrame: 240, endFrame: 599 },
    { id: 'st4', kind: 'room_bed', startFrame: 0, endFrame: 599 },
  ],
  audioBridges: [
    { shotId: 'shot_2', kind: 'j_cut', offsetFrames: -18, stemRef: 'st2' },
    { shotId: 'shot_4', kind: 'l_cut', offsetFrames: 24, stemRef: 'st4' },
  ],
});

const FAKE_IDS = [
  'nle-dock', 'nle-seq-title', 'nle-tc', 'nle-frame-read', 'nle-bpm-read', 'nle-merkle',
  'nle-play', 'nle-prev', 'nle-next', 'nle-ab', 'nle-aov-btn', 'nle-gate9-btn', 'nle-burst-btn',
  'nle-tracks', 'nle-ruler', 'nle-ticks', 'nle-drop-pin', 'nle-shots', 'nle-trans', 'nle-hits', 'nle-stems',
  'nle-shot-bar', 'nle-aov-drawer', 'nle-aov-seg', 'nle-aov-grid', 'nle-aov-note',
  'nle-aov-img-base_tone', 'nle-aov-img-normal', 'nle-aov-img-shadow', 'nle-aov-img-print',
  'nle-gate9-drawer', 'nle-gate9-metrics', 'nle-gate9-img', 'nle-gate9-note',
  'nle-burst-drawer', 'nle-burst-meta', 'nle-burst-img', 'nle-burst-note',
  'lv-empty', 'lv-img-a', 'lv-video', 'lv-clip-b', 'lv-wipe-handle', 'lv-tag-a', 'lv-tag-b', 'lv-proof-badge',
] as const;

interface FakeEl {
  id: string; hidden: boolean; textContent: string; innerHTML: string; title: string; src: string; alt: string;
  attrs: Record<string, string>; style: { properties: Record<string, string>; left: string; setProperty: (k: string, v: string) => void };
  listeners: Record<string, Array<(e: unknown) => void>>; classList: { toggle: () => void };
  setAttribute: (k: string, v: string) => void; addEventListener: (ev: string, fn: (e: unknown) => void) => void;
  dispatch: (ev: string, payload?: unknown) => void; pause: () => void;
  getBoundingClientRect: () => { left: number; width: number }; setPointerCapture: () => void; hasPointerCapture: () => boolean;
}
function makeFakeEl(id: string): FakeEl {
  const attrs: Record<string, string> = {}, properties: Record<string, string> = {}, listeners: Record<string, Array<(e: unknown) => void>> = {};
  return {
    id, hidden: id === 'nle-dock' || id.endsWith('-drawer'), textContent: '', innerHTML: '', title: '', src: '', alt: '', attrs,
    style: { properties, left: '', setProperty: (k, v) => { properties[k] = v; } }, listeners, classList: { toggle: () => {} },
    setAttribute: (k, v) => { attrs[k] = v; }, addEventListener: (ev, fn) => { (listeners[ev] ??= []).push(fn); },
    dispatch: (ev, p = {}) => { for (const fn of listeners[ev] ?? []) fn(p); },
    pause: () => {}, getBoundingClientRect: () => ({ left: 0, width: 600 }), setPointerCapture: () => {}, hasPointerCapture: () => false,
  };
}

const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

describe('Slice 3: Multi-Track NLE Cinema Timeline Dock UI', () => {
  it('renders #nle-dock inside the single #tab-live with Copperplate tokens, AOV labels, and zero forbidden strings', () => {
    const html = renderSakugraMcpAppHtml();
    expect(html.match(/id="tab-live"/g)).toHaveLength(1);
    const liveStart = html.indexOf('<section id="tab-live" class="on">');
    const packsStart = html.indexOf('<section id="tab-packs">');
    const dockIdx = html.indexOf('id="nle-dock"');
    expect(liveStart).toBeGreaterThan(-1);
    expect(dockIdx).toBeGreaterThan(liveStart);
    expect(dockIdx).toBeLessThan(packsStart);

    for (const token of [
      ...FAKE_IDS.slice(0, 19).map((id) => `id="${id}"`), 'id="nle-playhead"', 'id="nle-aov-drawer"', 'id="nle-gate9-drawer"', 'id="nle-burst-drawer"',
      'Base Tone', 'Normals', 'Shadow', 'Print', '#F7F3EA', '#EFE9DC', '#141311', '#D6361F', '#1E3F73',
    ]) expect(html, token).toContain(token);

    expect(html).not.toMatch(/\bDiffuse\b/i);
    expect(html).not.toContain('#FFE845');
    expect(html).not.toContain('Sakugra');
    expect(html).not.toMatch(/https?:\/\//);
    expect(SAKUGRA_APP_CSS).not.toMatch(/gradient\(/i);
    for (const m of html.matchAll(/box-shadow:([^;}]+)/g)) expect(m[1], m[0]).toMatch(/^0 0 0 1px /);
    expect(scanTextForLegalIssues(html, 'mcpAppHtml')).toEqual([]);
  });

  it('keeps liveClientTimeline.ts browser-clean (zero node:* imports), LF-only, and within file size budgets', () => {
    const tlBuf = readFileSync(join(STUDIO_SRC, 'mcpApp/liveClientTimeline.ts'));
    const tlSrc = tlBuf.toString('utf8');
    expect(tlBuf.byteLength).toBeLessThanOrEqual(28 * 1024);
    expect(tlBuf.includes(0x0d)).toBe(false);
    expect(tlSrc).not.toMatch(/['"]node:/);
    expect(tlSrc).toContain('export function wireCinemaTimelineDock');

    for (const f of ['mcpAppHtml.ts', 'mcpAppStyles.ts']) {
      const buf = readFileSync(join(STUDIO_SRC, f));
      expect(buf.byteLength, f).toBeLessThan(35 * 1024);
      expect(buf.includes(0x0d), f).toBe(false);
    }
  });

  it('rebuilt liveClient.iife.js bundles the NLE timeline dock, has zero raw URLs, and passes syntax verification', () => {
    expect(existsSync(BUILT_IIFE)).toBe(true);
    const iife = readFileSync(BUILT_IIFE, 'utf8');
    expect(iife.length).toBeGreaterThan(150_000);
    expect(iife).not.toMatch(/https?:\/\//);
    for (const m of ['nle-dock', 'nle-shots', 'nle-trans', 'nle-hits', 'nle-stems', 'sequence_frame', 'sequence_pass_peel', 'render_microburst', 'gate9_plate', 'cinema_timeline']) {
      expect(iife, m).toContain(m);
    }
    expect(() => new Function(iife)).not.toThrow();
  });

  it('formats 60fps timecode, extracts timeline summaries, and hydrates tracks & toolbar RPCs deterministically', async () => {
    expect(formatCinemaTimecode(0, 60)).toBe('00:00:00');
    expect(formatCinemaTimecode(65, 60)).toBe('00:01:05');
    expect(formatCinemaTimecode(3661, 60)).toBe('01:01:01');

    const summary = buildCinemaTimelineSummary(sampleDoc(), { sightPlateMediaId: 'sight_plate_abc1234567' });
    expect(extractTimelineSummary({ timeline: summary })?.id).toBe('seq_atelier_proof');
    expect(extractTimelineSummary({ timelineSummary: summary })?.id).toBe('seq_atelier_proof');
    expect(extractTimelineSummary({ snapshot: { timeline: summary } })?.id).toBe('seq_atelier_proof');
    expect(extractTimelineSummary({ unrelated: true })).toBeNull();

    const els = new Map<string, FakeEl>(FAKE_IDS.map((id) => [id, makeFakeEl(id)]));

    const prevDoc = (globalThis as { document?: unknown }).document;
    (globalThis as { document?: unknown }).document = { querySelectorAll: () => [] };
    try {
      const calls: Array<{ name: string; args?: Record<string, unknown> }> = [];
      const ctx: TimelineDockContext = {
        $: <T extends HTMLElement = HTMLElement>(id: string) => (els.get(id) as unknown as T) ?? null,
        callTool: vi.fn(async (name: string, args?: Record<string, unknown>) => {
          calls.push({ name, args });
          if (name === 'sakugra_audio') {
            return { ok: true, content: [], structured: { gate9Pass: true, integratedLufs: -14.2, truePeakDbTp: -1.3, lraLu: 10.4, sightPlateMediaId: 'sight_plate_abc1234567' } };
          }
          return { ok: true, content: [{ type: 'image', mimeType: 'image/png', data: 'iVBORw0KGgo=' }], structured: { ok: true, distinctFrames: 12, png_sha256: 'deadbeef12345678' } };
        }),
        loadMedia: vi.fn(async (mediaId: string) => ({ mimeType: 'image/png', dataUrl: 'data:image/png;base64,AAAA', label: mediaId, sha256: 'abcdef123456' })),
        displayPass: vi.fn(async () => {}),
        setSplitMode: vi.fn(),
        setLiveBanner: vi.fn(),
        setStatus: vi.fn(),
        syncContextToModel: vi.fn(async () => {}),
        getSessionId: () => 'thread_seq_ui',
        getPassMedia: () => undefined,
      };

      const dock = wireCinemaTimelineDock(ctx);
      dock.updateTimeline(summary);

      expect(els.get('nle-dock')!.hidden).toBe(false);
      expect(els.get('nle-seq-title')!.textContent).toBe('Copperplate Resonance Reel');
      expect(els.get('nle-bpm-read')!.textContent).toBe('120 BPM · 60fps');
      expect(els.get('nle-drop-pin')!.hidden).toBe(false);
      expect(els.get('nle-drop-pin')!.style.left).toBe('70.000%');

      const hasHtml = (id: string, tokens: readonly string[]): void => {
        const s = els.get(id)!.innerHTML;
        for (const tok of tokens) expect(s, tok).toContain(tok);
      };
      hasHtml('nle-shots', ['E23', 'B06', 'C15', 'E25', 'B10', 'unified_scene', 'eval_script', 'blender_aov', 'rig_cloth', 'proof_plate', 'nle-settle-tick', 'nle-shot-hash']);
      hasHtml('nle-trans', ['WHIP_BLUR', 'AOV_PEEL', 'CARTRIDGE_MORPH', 'ASCII_LOCK', '12f Burst', 'data-trans-burst="shot_2"']);
      hasHtml('nle-hits', ['is-vacuum', 'VAC 120ms', 'is-impact', 'is-riser', '120ms negative-space silence before strike', 'J-CUT', 'L-CUT']);
      hasHtml('nle-stems', ['vault_foley', 'soundfont_midi', 'synth_score', 'room_bed']);

      dock.setPlayheadFrame(120, false);
      expect(dock.getState()).toMatchObject({ visible: true, frame: 120, activeShotId: 'shot_2' });
      expect(els.get('nle-tc')!.textContent).toBe('00:02:00');

      const hasCall = (name: string, fn: (a?: Record<string, unknown>) => boolean): boolean => calls.some((c) => c.name === name && fn(c.args));
      els.get('nle-next')!.dispatch('click');
      expect(dock.getState().activeShotId).toBe('shot_3');
      expect(hasCall('sakugra_render', (a) => a?.action === 'sequence_frame' && a?.frame === 240 && a?.sessionId === 'thread_seq_ui')).toBe(true);

      els.get('nle-ab')!.dispatch('click'); await flush();
      expect(hasCall('sakugra_render', (a) => a?.action === 'ab_wipe' && a?.shotId === 'shot_3')).toBe(true);

      els.get('nle-aov-btn')!.dispatch('click'); await flush();
      expect(els.get('nle-aov-drawer')!.hidden).toBe(false);
      expect(hasCall('sakugra_render', (a) => a?.action === 'sequence_pass_peel')).toBe(true);

      els.get('nle-gate9-btn')!.dispatch('click'); await flush();
      expect(els.get('nle-gate9-drawer')!.hidden).toBe(false);
      expect(hasCall('sakugra_audio', (a) => a?.action === 'gate9_plate')).toBe(true);
      expect(els.get('nle-gate9-metrics')!.textContent).toContain('-14.2 LUFS');

      els.get('nle-burst-btn')!.dispatch('click'); await flush();
      expect(els.get('nle-burst-drawer')!.hidden).toBe(false);
      expect(hasCall('sakugra_render', (a) => a?.action === 'render_microburst')).toBe(true);

      els.get('nle-trans')!.dispatch('click', { target: { closest: () => ({ dataset: { transBurst: 'shot_2', transFrame: '120' } }) } });
      await flush();
      expect(hasCall('sakugra_render', (a) => a?.action === 'render_microburst' && a?.shotId === 'shot_2' && a?.transition === true)).toBe(true);

      els.get('nle-hits')!.dispatch('click', { target: { closest: () => ({ dataset: { hitFrame: '412', communicates: '120ms negative-space silence before strike' } }) } });
      expect(els.get('nle-shot-bar')!.textContent).toContain('120ms negative-space silence before strike');

      dock.reset();
      expect(els.get('nle-dock')!.hidden).toBe(true);
      const b64 = Buffer.from(JSON.stringify(summary), 'utf8').toString('base64');
      (ctx.loadMedia as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ mimeType: 'application/json', dataUrl: `data:application/json;base64,${b64}`, label: 'Timeline', sha256: '11223344', passName: 'cinema_timeline' });
      dock.syncMediaCatalog(new Map([['cinema_timeline', { mediaId: 'tl_1', mimeType: 'application/json', label: 'Timeline', passName: 'cinema_timeline', sha256: '11223344', bytesLength: 1024 }]]));
      await flush();
      expect(els.get('nle-dock')!.hidden).toBe(false);
      expect(dock.getState().visible).toBe(true);
    } finally {
      (globalThis as { document?: unknown }).document = prevDoc;
    }
  });
});
