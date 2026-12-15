/** Shape check for an `mcp_render` event pushed to a running Desktop Studio: only a real PNG whose SHA-256 matches and that claims 0 AI pixels is re-broadcast. */
import { sha256Hex } from '@sakugra/contracts';

const ID = /^[a-z][a-z0-9_]{0,63}$/;
const PNG_SIG = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** ~24 MB of PNG: a 4K poster fits, a runaway payload does not. */
const MAX_PNG_B64 = 32 * 1024 * 1024;

// a type alias (not an interface) so it stays assignable to the server's Record<string, unknown> events
export type McpRenderMessage = {
  type: 'mcp_render';
  tool: string;
  cartridgeId?: string;
  title?: string;
  width: number;
  height: number;
  pngBase64?: string;
  sha256: string;
  touchedControls?: string[];
  recipeArgs?: Record<string, unknown>;
  ai_generated_pixels: 0;
  timestamp: string;
};

/** Validate an `mcp_render` body and re-pick it field by field; returns `{ error }` for the first problem. */
export function mcpRenderMessage(body: unknown): McpRenderMessage | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'body must be an object' };
  const b = body as Record<string, unknown>;
  if (typeof b.tool !== 'string' || !ID.test(b.tool)) return { error: 'tool must be a lowercase tool id' };
  if (b.cartridgeId !== undefined && (typeof b.cartridgeId !== 'string' || !ID.test(b.cartridgeId))) return { error: 'cartridgeId must be a lowercase id' };
  if (b.title !== undefined && (typeof b.title !== 'string' || b.title.length > 160)) return { error: 'title must be at most 160 characters' };
  for (const k of ['width', 'height']) {
    if (!Number.isInteger(b[k]) || (b[k] as number) < 0 || (b[k] as number) > 8192) return { error: `${k} must be an integer in 0..8192` };
  }
  if (b.ai_generated_pixels !== 0) return { error: 'ai_generated_pixels must be 0' };
  if (typeof b.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(b.sha256)) return { error: 'sha256 must be 64 lowercase hex characters' };
  if (b.pngBase64 !== undefined && b.pngBase64 !== '') {
    if (typeof b.pngBase64 !== 'string' || b.pngBase64.length > MAX_PNG_B64 || !/^[A-Za-z0-9+/]*={0,2}$/.test(b.pngBase64)) return { error: 'pngBase64 must be base64' };
    const png = new Uint8Array(Buffer.from(b.pngBase64, 'base64'));
    if (!PNG_SIG.every((v, i) => png[i] === v)) return { error: 'pngBase64 is not a PNG' };
    if (sha256Hex(png) !== b.sha256) return { error: 'sha256 does not match the PNG bytes' };
  }
  let touchedControls: string[] | undefined;
  if (b.touchedControls !== undefined) {
    if (!Array.isArray(b.touchedControls) || b.touchedControls.length > 12) return { error: 'touchedControls must be an array of at most 12 strings' };
    for (const c of b.touchedControls) {
      if (typeof c !== 'string' || c.length === 0 || c.length > 40 || /[\0\r\n<>]/.test(c)) return { error: 'each touchedControls entry must be a safe string of 1..40 chars' };
    }
    touchedControls = [...(b.touchedControls as string[])];
  }
  let recipeArgs: Record<string, unknown> | undefined;
  if (b.recipeArgs !== undefined) {
    if (!b.recipeArgs || typeof b.recipeArgs !== 'object' || Array.isArray(b.recipeArgs)) return { error: 'recipeArgs must be a plain object' };
    let serialized = '';
    try {
      serialized = JSON.stringify(b.recipeArgs);
    } catch {
      return { error: 'recipeArgs must be JSON-serializable' };
    }
    if (serialized.length > 4096) return { error: 'recipeArgs exceeds 4096 bytes' };
    recipeArgs = JSON.parse(serialized) as Record<string, unknown>;
  }
  const ts = typeof b.timestamp === 'string' && b.timestamp.length <= 40 && !Number.isNaN(Date.parse(b.timestamp)) ? b.timestamp : new Date().toISOString();
  const out: McpRenderMessage = { type: 'mcp_render', tool: b.tool, width: b.width as number, height: b.height as number, sha256: b.sha256, ai_generated_pixels: 0, timestamp: ts };
  if (b.cartridgeId !== undefined) out.cartridgeId = b.cartridgeId as string;
  if (b.title !== undefined) out.title = b.title as string;
  if (typeof b.pngBase64 === 'string' && b.pngBase64) out.pngBase64 = b.pngBase64;
  if (touchedControls !== undefined) out.touchedControls = touchedControls;
  if (recipeArgs !== undefined) out.recipeArgs = recipeArgs;
  return out;
}
