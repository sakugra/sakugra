/**
 * `sakugra_bake_glb_sprite` (Node): rigged binary glTF 2.0 (`.glb`) -> 8-direction sprite sheet,
 * camera-space normal map, hurtbox/weapon-hitbox JSON, and Godot 4 `.tres` baker with Zero-AI
 * provenance receipt (`ai_generated_pixels: 0`).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  STYLE_CARTRIDGES,
  createProvenanceReceipt,
  sha256Hex,
  verifyProvenanceReceipt,
  type GlbSpriteBakeOptions,
  type ProvenanceAssetEntry,
} from '@sakugra/contracts';
import {
  bakeRiggedGlbSpriteSheet,
  buildSyntheticSkinnedGlbWarrior,
  parseRiggedGlb,
} from '@sakugra/rig-core';
import type { SakugraToolDef, McpToolResult } from './mcpToolsSpec.ts';
import { base64ToBytes, type StudioToolContext } from './studioToolContext.ts';
import { confine } from './server/paths.ts';
import { DEFAULT_EXPORT_ROOT, REPO_ROOT } from './server/proc.ts';

export const GLB_SPRITE_TOOL = 'sakugra_bake_glb_sprite';

export interface GlbSpriteToolContext extends StudioToolContext {
  containRoot?: string;
}

const SLUG_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const WEAPON_CHOICES = ['none', 'katana', 'greatsword', 'staff'] as const;
const CLOTH_CHOICES = ['none', 'scarf', 'cape'] as const;

export const GLB_SPRITE_MCP_TOOLS: readonly SakugraToolDef[] = [
  {
    name: GLB_SPRITE_TOOL,
    description:
      'Bake an 8-direction sprite sheet, camera-space normal map, hurtbox/weapon-hitbox boxes, and Godot 4 .tres from a rigged binary glTF 2.0 (.glb) via base64, a repo-confined path, or the built-in synthetic skinned warrior. Supports bone-socket weapons with 3D crescent smears, classical Verlet cloth, and all 33 Style Cartridges. Returns the Base Tone PNG and a verified Zero-AI provenance receipt (0 AI pixels).',
    inputSchema: {
      type: 'object',
      properties: {
        glbBase64: { type: 'string', description: 'Base64-encoded binary .glb bytes.' },
        glbRelPath: { type: 'string', description: 'Relative path to a .glb confined inside the workspace root.' },
        clipName: { type: 'string', description: 'Animation clip name (defaults to the first clip in the .glb).' },
        keyCount: { type: 'integer', minimum: 4, maximum: 16, default: 6 },
        cellSize: { type: 'integer', minimum: 16, maximum: 256, default: 64 },
        cartridgeId: { type: 'string', enum: STYLE_CARTRIDGES.map((c) => c.id), default: 'dore_engraving' },
        weaponId: { type: 'string', enum: [...WEAPON_CHOICES], default: 'none' },
        socketJointName: { type: 'string', description: 'Joint name to attach the weapon socket (defaults to auto-detected rightHand).' },
        smearOnStrike: { type: 'boolean', default: true },
        clothKind: { type: 'string', enum: [...CLOTH_CHOICES], default: 'none' },
        writeFiles: { type: 'boolean', default: false },
        slug: { type: 'string', pattern: SLUG_RE.source, description: 'Output directory slug under <exportRoot>/_glb_sprites/<slug>/ when writeFiles is true.' },
      },
      additionalProperties: false,
    },
  },
];

function failure(error: string): McpToolResult {
  return {
    isError: true,
    structured: { ok: false, error },
    content: [{ type: 'text', text: JSON.stringify({ ok: false, error }) }],
  };
}

function str(v: unknown): string | undefined {
  return typeof v === 'string' && v.length > 0 ? v : undefined;
}

async function bakeGlbSprite(args: Record<string, unknown>, ctx: GlbSpriteToolContext = {}): Promise<McpToolResult> {
  const b64 = str(args.glbBase64);
  const rel = str(args.glbRelPath);
  if (b64 && rel) return failure('provide either glbBase64 or glbRelPath, not both');

  let glbBytes: Uint8Array;
  let sourceKind: 'base64' | 'path' | 'demo_warrior';
  if (b64) {
    glbBytes = base64ToBytes(b64);
    sourceKind = 'base64';
  } else if (rel) {
    if (rel.includes('\0')) return failure('glbRelPath contains a NUL byte');
    const normalizedRel = rel.replace(/\\/g, '/');
    if (!/\.glb$/i.test(normalizedRel)) return failure('glbRelPath must end in .glb');
    const root = resolve(ctx.containRoot ?? REPO_ROOT);
    const abs = confine(root, normalizedRel);
    glbBytes = new Uint8Array(readFileSync(abs));
    sourceKind = 'path';
  } else {
    glbBytes = buildSyntheticSkinnedGlbWarrior();
    sourceKind = 'demo_warrior';
  }

  const slug = args.slug === undefined ? 'warrior-glb' : typeof args.slug === 'string' ? args.slug : '';
  if (args.slug !== undefined && !SLUG_RE.test(slug)) {
    return failure('slug must match ^[a-z0-9][a-z0-9_-]{0,63}$');
  }
  const writeFiles = args.writeFiles === true;
  if (writeFiles && !SLUG_RE.test(slug)) {
    return failure('valid slug is required when writeFiles is true');
  }

  const keyCount = args.keyCount === undefined ? 6 : Number(args.keyCount);
  if (!Number.isInteger(keyCount) || keyCount < 4 || keyCount > 16) {
    return failure('keyCount must be an integer between 4 and 16');
  }
  const cellSize = args.cellSize === undefined ? 64 : Number(args.cellSize);
  if (!Number.isInteger(cellSize) || cellSize < 16 || cellSize > 256) {
    return failure('cellSize must be an integer between 16 and 256');
  }

  const cartridgeId = str(args.cartridgeId) ?? 'dore_engraving';
  if (!STYLE_CARTRIDGES.some((c) => c.id === cartridgeId)) {
    return failure(`unknown cartridgeId "${cartridgeId}"`);
  }

  const weaponId = args.weaponId === undefined ? 'none' : String(args.weaponId);
  if (!(WEAPON_CHOICES as readonly string[]).includes(weaponId)) {
    return failure(`weaponId must be one of ${WEAPON_CHOICES.join(', ')}`);
  }

  const clothKind = args.clothKind === undefined ? 'none' : String(args.clothKind);
  if (!(CLOTH_CHOICES as readonly string[]).includes(clothKind)) {
    return failure(`clothKind must be one of ${CLOTH_CHOICES.join(', ')}`);
  }

  const clipName = str(args.clipName);
  const socketJointName = str(args.socketJointName);
  const smearOnStrike = args.smearOnStrike === undefined ? true : Boolean(args.smearOnStrike);

  const rig = parseRiggedGlb(glbBytes);
  const bakeOpts: GlbSpriteBakeOptions = {
    ...(clipName ? { clipName } : {}),
    keyCount,
    cellSize,
    cartridgeId,
    ...(weaponId !== 'none'
      ? {
          socket: {
            weaponId,
            ...(socketJointName ? { jointName: socketJointName } : {}),
            smearOnStrike,
          },
        }
      : {}),
    ...(clothKind !== 'none' ? { cloth: { kind: clothKind as 'scarf' | 'cape' } } : {}),
  };

  const res = bakeRiggedGlbSpriteSheet(rig, bakeOpts);

  const boxesText =
    JSON.stringify(
      {
        width: res.width,
        height: res.height,
        cols: res.cols,
        rows: res.rows,
        cellSize: res.cellSize,
        dirs: res.dirs,
        keyCount: res.keyCount,
        diffuseSha256: res.diffuseSha256,
        normalSha256: res.normalSha256,
        ai_generated_pixels: 0,
        boxes: res.boxes,
      },
      null,
      2,
    ) + '\n';
  const boxesBytes = new TextEncoder().encode(boxesText);
  const tresBytes = new TextEncoder().encode(res.godotTres);

  const diffuseName = `${slug}_diffuse.png`;
  const normalName = `${slug}_normal.png`;
  const boxesName = `${slug}_boxes.json`;
  const tresName = `${slug}.tres`;

  const assets: ProvenanceAssetEntry[] = writeFiles
    ? [
        { path: diffuseName, bytes: res.diffusePng.byteLength, sha256: res.diffuseSha256, dimensions: [res.width, res.height], format: 'png' },
        { path: normalName, bytes: res.normalPng.byteLength, sha256: res.normalSha256, dimensions: [res.width, res.height], format: 'png' },
        { path: boxesName, bytes: boxesBytes.byteLength, sha256: sha256Hex(boxesBytes), format: 'json' },
        { path: tresName, bytes: tresBytes.byteLength, sha256: sha256Hex(tresBytes), format: 'tres' },
      ]
    : [
        { path: diffuseName, bytes: res.diffusePng.byteLength, sha256: res.diffuseSha256, dimensions: [res.width, res.height], format: 'png' },
      ];

  const seed = parseInt(res.diffuseSha256.slice(0, 8), 16);
  const kernels = [
    'rig-core/parseRiggedGlb',
    'rig-core/evaluateSkinnedGlbPose',
    'rig-core/bakeRiggedGlbSpriteSheet',
    ...(clothKind !== 'none' ? ['cloth-sim/verletHookean'] : []),
  ];
  const receipt = createProvenanceReceipt({
    bundleId: `sakugra-glb-sprite-${slug}`,
    seed,
    styleCartridges: [cartridgeId],
    kernels,
    assets,
  });

  const checkMap: Record<string, Uint8Array> = writeFiles
    ? {
        [diffuseName]: res.diffusePng,
        [normalName]: res.normalPng,
        [boxesName]: boxesBytes,
        [tresName]: tresBytes,
      }
    : { [diffuseName]: res.diffusePng };

  const verifyErrors = verifyProvenanceReceipt(receipt, checkMap);
  if (verifyErrors.length > 0) {
    return failure(`provenance verification failed: ${verifyErrors.join('; ')}`);
  }

  let outDirRel: string | null = null;
  let writtenFiles: Record<string, string> | null = null;
  if (writeFiles) {
    const exportRoot = resolve(ctx.exportRoot ?? DEFAULT_EXPORT_ROOT);
    outDirRel = `_glb_sprites/${slug}`;
    const outDirAbs = confine(exportRoot, outDirRel);
    mkdirSync(outDirAbs, { recursive: true });
    writeFileSync(join(outDirAbs, diffuseName), res.diffusePng);
    writeFileSync(join(outDirAbs, normalName), res.normalPng);
    writeFileSync(join(outDirAbs, boxesName), boxesBytes);
    writeFileSync(join(outDirAbs, tresName), tresBytes);
    writeFileSync(join(outDirAbs, 'provenance.json'), JSON.stringify(receipt, null, 2) + '\n');
    writtenFiles = {
      diffuse: `${outDirRel}/${diffuseName}`,
      normal: `${outDirRel}/${normalName}`,
      boxes: `${outDirRel}/${boxesName}`,
      tres: `${outDirRel}/${tresName}`,
      provenance: `${outDirRel}/provenance.json`,
    };
  }

  const structured: Record<string, unknown> = {
    kind: 'glb_sprite',
    ok: true,
    sourceKind,
    slug,
    width: res.width,
    height: res.height,
    cols: res.cols,
    rows: res.rows,
    cellSize: res.cellSize,
    keyCount: res.keyCount,
    cartridgeId,
    weaponId,
    clothKind,
    sha256: res.diffuseSha256,
    diffuseSha256: res.diffuseSha256,
    normalSha256: res.normalSha256,
    boxesCount: res.boxes.length,
    verified: true,
    ai_generated_pixels: 0,
    receipt,
    ...(writtenFiles ? { dir: outDirRel, files: writtenFiles } : {}),
  };

  const text = [
    `GLB 8-Dir Sprite Sheet (${sourceKind}): ${res.width}x${res.height} (${res.cols}x${res.rows} @ ${res.cellSize}px) · ${cartridgeId} · diffuse sha256 ${res.diffuseSha256} · 0 AI pixels`,
    writtenFiles ? `Wrote ${writtenFiles.diffuse}, ${writtenFiles.normal}, ${writtenFiles.boxes}, ${writtenFiles.tres}, ${writtenFiles.provenance}` : 'Pass writeFiles: true to export PNGs, boxes.json, .tres, and provenance.json.',
  ].join('\n');

  return {
    content: [
      { type: 'text', text },
      { type: 'image', mimeType: 'image/png', data: Buffer.from(res.diffusePng).toString('base64') },
    ],
    structured,
  };
}

export async function runGlbSpriteMcpTool(
  name: string,
  args: Record<string, unknown>,
  ctx?: GlbSpriteToolContext,
): Promise<McpToolResult> {
  try {
    if (name === GLB_SPRITE_TOOL) return await bakeGlbSprite(args, ctx ?? {});
    return failure(`unknown glb sprite tool ${name}`);
  } catch (e) {
    return failure((e as Error)?.message ?? String(e));
  }
}
