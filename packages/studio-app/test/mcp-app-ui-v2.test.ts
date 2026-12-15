/**
 * Atelier MCP App v2: real showcase thumbnails, showcase / sprite preview subjects, and the 4-tab heirloom UI.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { STYLE_CARTRIDGES, decodePng, sha256Hex, verifyProvenanceReceipt, type SakugraProvenanceReceipt } from '@sakugra/contracts';
import { renderSakugraMcpAppHtml } from '../src/mcpAppHtml.ts';
import { SAKUGRA_PLUGIN_TOOLS, callSakugraPluginTool } from '../src/mcpPluginServer.ts';

const SRC = fileURLToPath(new URL('../src/', import.meta.url));
type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const tool = (name: string): Any => SAKUGRA_PLUGIN_TOOLS.find((t) => t.name === name) as Any;

async function preview(args: Record<string, unknown>): Promise<{ s: Any; png: Uint8Array }> {
  const r = await callSakugraPluginTool('sakugra_preview_cartridge', args);
  expect(r.isError).not.toBe(true);
  const img = r.content.find((b) => b.type === 'image') as Any;
  return { s: r.structured as Any, png: new Uint8Array(Buffer.from(img.data, 'base64')) };
}
const verifies = (s: Any, png: Uint8Array): void => {
  const receipt = s.receipt as SakugraProvenanceReceipt;
  expect(s.png_sha256).toBe(sha256Hex(png));
  expect(receipt.zero_ai_attestation.ai_generated_pixels).toBe(0);
  expect(verifyProvenanceReceipt(receipt, { [receipt.assets[0].path]: png })).toEqual([]);
  expect(s.verified).toBe(true);
};

describe('Atelier MCP App v2', () => {
  it('sakugra_app_pack_thumbs is app-only and returns a 160x120 plate for every cartridge under 400 KB', async () => {
    expect(tool('sakugra_app_pack_thumbs')._meta.ui.visibility).toEqual(['app']);
    const s = (await callSakugraPluginTool('sakugra_app_pack_thumbs')).structured as Any;
    expect(Object.keys(s.thumbs).sort()).toEqual(STYLE_CARTRIDGES.map((c) => c.id).sort());
    let total = 0;
    for (const [id, b64] of Object.entries<string>(s.thumbs)) {
      total += b64.length;
      const d = decodePng(new Uint8Array(Buffer.from(b64, 'base64')));
      expect([d.width, d.height], id).toEqual([160, 120]);
    }
    expect(total).toBeLessThan(400 * 1024);
  });

  it('subject enum keeps kitsune as the programmatic default and adds showcase + sprite', async () => {
    expect(tool('sakugra_preview_cartridge').inputSchema.properties.subject.enum).toEqual(['showcase', 'sprite', 'kitsune', 'emblem']);
    expect((await preview({ cartridgeId: 'cad_cutaway', size: 32 })).s.subject).toBe('kitsune');
    // Back-compat: an unknown subject still falls back to the kitsune plate rather than erroring.
    expect((await preview({ cartridgeId: 'cad_cutaway', subject: 'nope', size: 32 })).s.subject).toBe('kitsune');
  });

  it('showcase returns the shipped plate bytes with a receipt that matches the site manifest', async () => {
    const { s, png } = await preview({ cartridgeId: 'cad_cutaway', subject: 'showcase' });
    const d = decodePng(png);
    expect([s.width, s.height]).toEqual([d.width, d.height]);
    expect(s.manifest_sha256_match).toBe(true);
    verifies(s, png);
  });

  it('sprite renders a deterministic 2x2 ShadowShinobi sheet through the cartridge', async () => {
    const a = await preview({ cartridgeId: 'risograph_2ink', subject: 'sprite' });
    const d = decodePng(a.png);
    expect([d.width, d.height]).toEqual([640, 480]);
    expect(a.s.poses.map((p: Any) => p.label)).toEqual(['Walk', 'Dash', 'Slash', 'Idle']);
    verifies(a.s, a.png);
    expect((await preview({ cartridgeId: 'risograph_2ink', subject: 'sprite' })).s.png_sha256).toBe(a.s.png_sha256);
    expect((await preview({ cartridgeId: 'cad_cutaway', subject: 'sprite' })).s.png_sha256).not.toBe(a.s.png_sha256);
  }, 60_000);

  it('the app can submit feedback, and the training opt-in ships unchecked', () => {
    expect(tool('sakugra_submit_feedback')._meta.ui.visibility).toContain('app');
    const html = renderSakugraMcpAppHtml();
    expect(html).toMatch(/<input[^>]*id="fb-train"[^>]*>/);
    expect(html.match(/<input[^>]*id="fb-train"[^>]*>/)![0]).not.toContain('checked');
    expect(html).toContain('Share anonymized rig/curve parameters to help train Sakugra Co-Director solver');
  });

  it('ships the 4-tab heirloom chrome: new palette, no offset shadows, no grid scroll-trap', () => {
    const html = renderSakugraMcpAppHtml();
    const n = STYLE_CARTRIDGES.length;
    for (const s of ['Style Packs', 'Mocap &#8594; Sprite', 'Director &amp; Sound', 'Feedback', `All ${n}`, `${n}-Style Cartridges`, 'data-pack="F"', 'Pack F · Optical &amp; Poster', 'Showcase Scene', 'Game Sprite Strip', 'Use Style in Chat', 'Bake 8-Dir Sheet',
      '#F7F3EA', '#FFFDF8', '#181512', '#E03A2A', '#13110F', '#1C1916', '#F4EDE0', '#A89F91', '#FF4D3A', 'sakugra_app_pack_thumbs', 'Inspect / Copy Receipt']) {
      expect(html, s).toContain(s);
    }
    // Every box-shadow is a zero-offset ring.
    for (const m of html.matchAll(/box-shadow:([^;}]+)/g)) expect(m[1], m[0]).toMatch(/^0 0 0 1px /);
    expect(html).not.toMatch(/max-height:\s*220px/);
  });

  it('every split source file stays under 35 KB with LF endings', () => {
    for (const f of ['mcpAppHtml.ts', 'mcpAppStyles.ts', 'mcpAppScript.ts', 'mcpPluginServer.ts', 'mcpPreviewSprites.ts']) {
      const buf = readFileSync(SRC + f);
      expect(buf.length, f).toBeLessThan(35 * 1024);
      expect(buf.includes(13), f).toBe(false);
    }
  });
});
