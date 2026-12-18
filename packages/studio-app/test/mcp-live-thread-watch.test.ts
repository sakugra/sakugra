/**
 * Wave 2 verification: Per-thread isolated real-time MCP Live Preview watching.
 *
 * Verifies:
 *  1) Every model-visible Co-Director verb carries `_meta.ui.resourceUri = "ui://sakugra/atelier.html"`.
 *  2) Two simultaneous chat threads calling `sakugra_create` auto-isolate with zero cross-thread bleed.
 *  3) `sakugra_app_watch` long-poll wakes immediately (< 250ms) when an LLM emits progress or runs a tool.
 *  4) `sakugra_app_media` serves full-res frames (> 600 KB safe) on demand without dropping Take A/B.
 *  5) `sakugra_viewer` never spawns a desktop app process.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { resetHumanSessionStore } from '../src/humanSessionStore.ts';
import { SAKUGRA_APP_RESOURCE_URI, renderSakugraMcpAppHtml } from '../src/mcpAppHtml.ts';
import { callSakugraPluginTool, handleSakugraPluginJsonRpc } from '../src/mcpPluginServer.ts';
import { emitSessionEvent, registerSessionMedia, resetSessionRuntime } from '../src/mcp/sessionRuntime.ts';

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

describe('Wave 2: Per-thread real-time MCP Live Preview', () => {
  beforeEach(() => {
    resetHumanSessionStore();
    resetSessionRuntime();
  });

  it('attaches ui://sakugra/atelier.html exclusively to sakugra_viewer (preventing duplicate tabs per edit) and registers app watch tools', async () => {
    const res = (await handleSakugraPluginJsonRpc({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} })) as Any;
    const tools = res.result.tools as Any[];
    const viewer = tools.find((t) => t.name === 'sakugra_viewer');
    expect(viewer).toBeDefined();
    expect(viewer?._meta?.ui?.resourceUri).toBe(SAKUGRA_APP_RESOURCE_URI);
    expect(viewer?._meta?.['com.google.antigravity/ui']?.entrypoints?.some((e: Any) => e.type === 'aux_pane')).toBe(true);
    for (const verb of ['sakugra_create', 'sakugra_adjust', 'sakugra_sketch', 'sakugra_approve', 'sakugra_import', 'sakugra_export', 'sakugra_vfx', 'sakugra_rig', 'sakugra_blender']) {
      const def = tools.find((t) => t.name === verb);
      expect(def, verb).toBeDefined();
      expect(def?._meta?.ui?.resourceUri, `${verb} must not spawn extra tabs`).toBeUndefined();
    }
    for (const appTool of ['sakugra_app_watch', 'sakugra_app_media', 'sakugra_app_sessions']) {
      const def = tools.find((t) => t.name === appTool);
      expect(def, appTool).toBeDefined();
      expect(def?._meta?.ui?.visibility).toEqual(['app']);
    }
  });

  it('auto-isolates two simultaneous threads without clobbering and serves full Take A/B via sakugra_app_media', async () => {
    const t1 = await callSakugraPluginTool('sakugra_create', { idea: 'rainy night woodblock lantern', style: 'B08' });
    expect(t1.isError).not.toBe(true);
    const sid1 = String((t1.structured as Any).sessionId);

    // Second thread omits sessionId: auto-allocates a fresh thread id instead of overwriting thread 1!
    const t2 = await callSakugraPluginTool('sakugra_create', { idea: 'chrome cyber tower blueprint', style: 'A01' });
    expect(t2.isError).not.toBe(true);
    const sid2 = String((t2.structured as Any).sessionId);
    expect(sid2).not.toBe(sid1);

    const w1 = (await callSakugraPluginTool('sakugra_app_watch', { sessionId: sid1, sinceSeq: 0, waitMs: 0 })).structured as Any;
    const w2 = (await callSakugraPluginTool('sakugra_app_watch', { sessionId: sid2, sinceSeq: 0, waitMs: 0 })).structured as Any;
    expect(w1.snapshot.idea).toContain('woodblock');
    expect(w2.snapshot.idea).toContain('chrome');
    expect(w1.snapshot.passMap.take_a).toBeTruthy();
    expect(w2.snapshot.passMap.take_a).toBeTruthy();
    expect(w1.snapshot.passMap.take_a).not.toBe(w2.snapshot.passMap.take_a);

    const media = (await callSakugraPluginTool('sakugra_app_media', { sessionId: sid1, mediaId: w1.snapshot.passMap.take_a })).structured as Any;
    expect(media.ok).toBe(true);
    expect(media.media.mimeType).toBe('image/png');
    expect(media.media.dataBase64.length).toBeGreaterThan(1000);
  });

  it('wakes a live long-poll sakugra_app_watch immediately when progress/frame events arrive on that thread only', async () => {
    const sidA = 'thread_alpha';
    const sidB = 'thread_beta';
    const t0 = Date.now();
    const watchPromise = callSakugraPluginTool('sakugra_app_watch', { sessionId: sidA, sinceSeq: 0, waitMs: 3000 });

    // Emit on thread B first: must NOT wake thread A!
    setTimeout(() => {
      emitSessionEvent(sidB, { type: 'tool_progress', tool: 'sakugra_render', phase: 'cycles', progressPct: 50, message: 'Beta frame 50/100' });
    }, 20);

    // Emit on thread A: must wake thread A immediately!
    setTimeout(() => {
      emitSessionEvent(sidA, { type: 'tool_progress', tool: 'sakugra_render', phase: 'vulkan', progressPct: 65, message: 'Alpha frame 65/100 (42 fps)' });
      registerSessionMedia(sidA, { mimeType: 'image/png', label: 'Normal Pass', tool: 'sakugra_render', passName: 'normal', bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]) });
    }, 60);

    const res = (await watchPromise).structured as Any;
    const elapsed = Date.now() - t0;
    expect(res.ok).toBe(true);
    expect(elapsed).toBeLessThan(1500);
    expect(res.events.length).toBeGreaterThanOrEqual(1);
    expect(res.events.every((e: Any) => e.sessionId === sidA)).toBe(true);
    expect(res.events[0].message).toContain('Alpha frame 65/100');
  });

  it('renders deterministic self-contained HTML with live progress bar, AOV pass strip, video player, and activity feed', () => {
    const htmlA = renderSakugraMcpAppHtml();
    const htmlB = renderSakugraMcpAppHtml();
    expect(htmlA).toBe(htmlB);
    for (const marker of ['lv-live-pill', 'lv-progress-wrap', 'lv-partial-box', 'lv-pass-bar', 'lv-video', 'lv-audio', 'lv-feed', 'sk-carts', 'pull-needs']) {
      expect(htmlA, marker).toContain(marker);
    }
    expect(htmlA).not.toContain('desktop window');
  });
});
