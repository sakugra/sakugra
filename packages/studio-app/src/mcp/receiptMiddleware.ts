import {
  createProvenanceReceipt, sha256Hex, verifyProvenanceReceipt,
  type SakugraProvenanceReceipt,
} from '@sakugra/contracts';
import {
  broadcastMcpRenderToStudio, mcpRenderEventFor, type McpToolResult, type ToolCallContext,
} from '../mcpToolsSpec.ts';

type ReceiptInput = Parameters<typeof createProvenanceReceipt>[0];
type ReceiptAsset = ReceiptInput['assets'][number];

export interface ReceiptArtifact extends Omit<ReceiptAsset, 'bytes' | 'sha256'> {
  readonly buffer: Uint8Array;
}

/** Bind the actual artifact bytes to a deterministic receipt before returning or writing it. */
export function withProvenanceReceipt(options: Omit<ReceiptInput, 'assets'>, artifacts: readonly ReceiptArtifact[]) {
  const assets = artifacts.map(({ buffer, ...asset }) => ({ ...asset, bytes: buffer.byteLength, sha256: sha256Hex(buffer) }));
  const receipt = createProvenanceReceipt({ ...options, assets });
  const files = Object.fromEntries(artifacts.map(({ path, buffer }) => [path, buffer]));
  const verified = receipt.zero_ai_attestation.ai_generated_pixels === 0 && verifyProvenanceReceipt(receipt, files).length === 0;
  return { receipt, verified };
}

/** Verify an inline PNG against the receipt already produced by an existing tool. */
export function finishArtifactTool(name: string, args: Record<string, unknown>, result: McpToolResult, ctx: ToolCallContext, mirror: boolean): McpToolResult {
  if (result.isError) return result;
  const receipt = result.structured?.receipt as SakugraProvenanceReceipt | undefined;
  const png = result.content.find((item) => item.type === 'image' && item.mimeType === 'image/png')?.data;
  if (receipt?.assets?.length === 1 && receipt.assets[0].format === 'png' && png) {
    const files = { [receipt.assets[0].path]: new Uint8Array(Buffer.from(png, 'base64')) };
    if (receipt.zero_ai_attestation.ai_generated_pixels !== 0 || verifyProvenanceReceipt(receipt, files).length > 0) {
      return { ...result, isError: true, structured: { ...result.structured, ok: false, verified: false } };
    }
  }
  if (mirror && result.structured?.verified !== false) {
    const event = mcpRenderEventFor(name, args, result);
    if (event) void broadcastMcpRenderToStudio(event, { ctx });
  }
  return result;
}
