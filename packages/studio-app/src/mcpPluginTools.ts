/** Input schemas and shared constants for the Sakugra MCP plugin. */
import { COMPANION_ENVIRONMENT_MODES, COMPUTE_MODES, STYLE_CARTRIDGES } from '@sakugra/contracts';
import { ACTIVE_PASSES } from './server/directorStateApi.ts';
import { COMPOSE_POSTER_INPUT_SCHEMA } from './composePoster.ts';
import type { MocapMode } from './coDirector.ts';
import { type SakugraToolDef as BaseToolDef } from './mcp.ts';
import { SAKUGRA_APP_RESOURCE_URI } from './mcpAppHtml.ts';
import { PREVIEW_SUBJECTS } from './mcpPreviewSprites.ts';
import { MESH_IMPORT_MCP_TOOLS } from './meshImportMcp.ts';
import { XRAY_MCP_TOOLS } from './xrayShowcaseMcp.ts';
import { GLB_SPRITE_MCP_TOOLS } from './glbSpriteMcp.ts';
import { MCP_MUSIC_TOOLS } from './mcpMusicTools.ts';
import { FEEDBACK_CATEGORIES } from './ui/feedbackDrawer.ts';

export interface SakugraToolDef extends BaseToolDef {
  _meta?: Record<string, unknown>;
}

export const SAKUGRA_SERVER_INFO = { name: 'sakugra-atelier-mcp', version: '3.0.0' } as const;
export const DIRECT_SUBJECTS = ['kitsune', 'emblem', 'showcase', 'sprite', 'founder_bust', 'astrolabe', 'active_blender'] as const;
export const ASPECT_SIZE: Readonly<Record<string, readonly [number, number]>> = { '9:16': [540, 960], '16:9': [960, 540], '1:1': [720, 720], '4:3': [800, 600] };
export const SUPPORTED_PROTOCOL_VERSIONS = ['2024-11-05', '2025-03-26', '2025-06-18', '2025-11-25'] as const;
export const APP_RESOURCE_META = { ui: { prefersBorder: false } } as const;
export const MOCAP_MODES: readonly MocapMode[] = ['hand', 'face', 'full_body'];
const POSTER_BASE_PROPS = (COMPOSE_POSTER_INPUT_SCHEMA.properties ?? {}) as Record<string, Record<string, unknown>>;
const POSTER_SUBJECT_ENUM = [...new Set([...((POSTER_BASE_PROPS.subject?.enum as readonly string[] | undefined) ?? []), 'founder_bust', 'astrolabe'])];
const POSTER_INPUT_SCHEMA: Record<string, unknown> = {
  ...COMPOSE_POSTER_INPUT_SCHEMA,
  properties: {
    ...POSTER_BASE_PROPS,
    subject: { ...(POSTER_BASE_PROPS.subject ?? {}), enum: POSTER_SUBJECT_ENUM },
    allowRawOverride: { type: 'boolean', default: false },
  },
};

export const NATIVE_TOOLS: readonly SakugraToolDef[] = [
  {
    name: 'sakugra_open_atelier',
    description: 'Open the interactive Sakugra Atelier MCP App (Style Packs with all 33 cartridges, Mocap -> Sprite coach, Director & Sound, Feedback). All arguments optional.',
    inputSchema: { type: 'object', properties: { idea: { type: 'string' } }, additionalProperties: false },
    _meta: {
      ui: { resourceUri: SAKUGRA_APP_RESOURCE_URI },
      'com.google.antigravity/ui': {
        entrypoints: [
          { type: 'aux_pane', title: 'Sakugra Atelier' },
          { type: 'global', title: 'Sakugra Atelier' },
        ],
      },
    },
  },
  {
    name: 'sakugra_direct',
    description:
      'ONE-CALL Prompt-First director: plans the prompt (5-cut anti-repeat), renders a deterministic PNG (Group F / founder_bust / astrolabe via the poster composer, else the cartridge preview, or the active Blender bridge frame), applies the Detail dial (>= 70 runs the 2x edge-tangent ink upscaler), verifies the Zero-AI receipt, mirrors to a live Studio and returns llmCoaching for the next step. A Detail set by the user in Studio wins unless overrideUserDetail is true. aspect applies to poster subjects.',
    inputSchema: {
      type: 'object',
      properties: {
        prompt: { type: 'string', minLength: 1 },
        detail: { type: 'number', minimum: 0, maximum: 100 },
        overrideUserDetail: { type: 'boolean', default: false },
        cartridgeId: { type: 'string', enum: STYLE_CARTRIDGES.map((c) => c.id) },
        subject: { type: 'string', enum: [...DIRECT_SUBJECTS] },
        passPeel: { type: 'string', enum: [...ACTIVE_PASSES] },
        aspect: { type: 'string', enum: Object.keys(ASPECT_SIZE) },
        environmentMode: { type: 'string', enum: [...COMPANION_ENVIRONMENT_MODES] },
        computeMode: { type: 'string', enum: [...COMPUTE_MODES] },
        wildcardCounterPitch: { type: 'boolean', default: false },
        intent: { type: 'string', enum: ['motion_60fps', 'still_poster', 'web_hero', 'optic_accent', 'any'] },
        sessionId: { type: 'string', maxLength: 64 },
        allowRawOverride: { type: 'boolean', default: false },
      },
      required: ['prompt'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_plan_idea',
    description: 'Deterministically map a natural-language creative idea onto the best of 33 Style Cartridges plus a rig, prop, camera and tool-chain recipe.',
    inputSchema: {
      type: 'object',
      properties: { idea: { type: 'string' }, allowRawOverride: { type: 'boolean', default: false } },
      required: ['idea'],
      additionalProperties: false,
    },
  },
  {
    name: 'sakugra_direct_human_mocap',
    description: 'Build a step-by-step Human Performance & Mocap Coaching Script (camera distance, palmScale calibration, lighting, 3-2-1 take cues, 1-Euro smoothing, retake tips).',
    inputSchema: {
      type: 'object',
      properties: {
        idea: { type: 'string' },
        mode: { type: 'string', enum: [...MOCAP_MODES] },
        cartridgeId: { type: 'string', enum: STYLE_CARTRIDGES.map((c) => c.id) },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'sakugra_recommend_methods',
    description: 'Deterministically pick the 3-4 best Sakugra engine methods (M0.1-M4.1: cloth, silhouette dome, live vs offline mocap, Vulkan cinema, foley, gates...) for an idea, plus the full method catalog summary.',
    inputSchema: {
      type: 'object',
      properties: { idea: { type: 'string' }, allowRawOverride: { type: 'boolean', default: false } },
      required: ['idea'],
      additionalProperties: false,
    },
  },
  {
    name: 'sakugra_list_cartridges',
    description: 'List the 33 deterministic Zero-AI Style Cartridges (id, short code, group, tier, 4-tier medium suitability, kernel, palette).',
    inputSchema: {
      type: 'object',
      properties: {
        tier: { type: 'string', enum: ['free_core', 'pro_studio'] },
        rosterTier: { type: 'string', enum: ['tier_a_hero_motion', 'tier_b_still_web', 'tier_c_optic_accent', 'tier_d_merged_retired'] },
        activeOnly: { type: 'boolean', default: false },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'sakugra_sculpt_prop',
    description:
      'Build a deterministic Zero-AI 3D hard-surface prop or architectural set piece from a semantic CSG/SDF recipe (sdfForge: gothic_lantern, faceted_relic, or custom JSON op-tree with MAT_* part IDs and sockets), run zero-token craftsmanship intersection lint, render a cartridge preview PNG, and return a verified SHA-256 provenance receipt.',
    inputSchema: {
      type: 'object',
      properties: {
        preset: { type: 'string', enum: ['gothic_lantern', 'faceted_relic'] },
        recipe: { type: 'object' },
        cartridgeId: { type: 'string', enum: STYLE_CARTRIDGES.map((c) => c.id) },
        resolution: { type: 'number', minimum: 48, maximum: 96 },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_preview_cartridge',
    description:
      'Preview a Style Cartridge; returns a PNG plus a SHA-256 Zero-AI provenance receipt. subject: "showcase" = the approved bespoke 4:3 showcase plate, "sprite" = a 640x480 sheet of four welded ShadowShinobi game poses (Walk, Dash, Slash, Idle) pressed through the cartridge, "kitsune" (default) = the Kitsune-Fude brush spirit, "emblem" = a seal disc. size applies to kitsune and emblem only.',
    inputSchema: {
      type: 'object',
      properties: {
        cartridgeId: { type: 'string', enum: STYLE_CARTRIDGES.map((c) => c.id) },
        subject: { type: 'string', enum: [...PREVIEW_SUBJECTS] },
        size: { type: 'integer', minimum: 32, maximum: 256 },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_compose_poster',
    description:
      'Deterministic one-call Group F poster & reveal composer: any of the 33 cartridges (default neoswiss_architectural_grid) over a subject, a Grotesk headline (0°, 90° or spiked) with a Hangul lockup, T2 optics (flutedGlass, directionalSmear, halationBloom, domainWarp) and a T5 sparkRevealProgress 0..1 contour reveal. Returns the PNG plus a verified Zero-AI provenance receipt (ai_generated_pixels 0).',
    inputSchema: POSTER_INPUT_SCHEMA,
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_app_pack_thumbs',
    description: 'Atelier app only: 160x120 thumbnails of all 33 showcase plates in one call (base64 PNG keyed by cartridge id, under 400 KB in total).',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['app'] } },
  },
  {
    name: 'sakugra_verify_provenance',
    description: 'Verify a Sakugra provenance receipt tree hash, and optionally the PNG bytes (base64) of its first asset.',
    inputSchema: {
      type: 'object',
      properties: { receipt: { type: 'object' }, pngBase64: { type: 'string' } },
      required: ['receipt'],
      additionalProperties: false,
    },
  },
  {
    name: 'sakugra_motion_audio_plate',
    description:
      'Gate 9 audio audit: render the motion/acoustic diagnostic plate and acoustic_sight_plate.png (spectrogram, loudness + vacuums, band M/S width, spectral balance) for a CinemaSceneDoc mix or a repo WAV. Returns both PNG paths: open acoustic_sight_plate.png with read_file before passing; LUFS/dBTP alone never pass. For StageSceneDocs use cf_motion_audio_plate.',
    inputSchema: {
      type: 'object',
      properties: {
        cinemaDoc: { type: 'object' },
        wavRelPath: { type: 'string', description: 'Repo-relative WAV to measure instead of the cinema mix.' },
        mp4RelPath: { type: 'string' },
        focusSec: { type: 'number', minimum: 0 },
        name: { type: 'string', description: 'Output folder name under <export-root>/_diagnostics/sakugra-audio/ (default: doc slug).' },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_asset_pull_sheet',
    description:
      'Pull-Sheet First (80/20 Vault Law): resolve each needed capability against the Premade Asset Vault. ok needs >= 80% vault staging, <= 20% bespoke, no gaps, no substitute beyond +-300 cents, and no impersonation (a tick pitched into a footstep is rejected). Optional query lists matching vault assets.',
    inputSchema: {
      type: 'object',
      properties: {
        specs: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              need: { type: 'string' },
              bespoke: { type: 'boolean' },
              substitute: { type: 'object', properties: { assetId: { type: 'string' }, pitchCents: { type: 'number' } }, required: ['assetId'] },
            },
            required: ['need'],
          },
        },
        query: {
          type: 'object',
          properties: { domain: { type: 'string', enum: ['audio', 'music', 'visual'] }, category: { type: 'string' }, provides: { type: 'string' }, tags: { type: 'array', items: { type: 'string' } }, text: { type: 'string' } },
        },
      },
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_verify_vault',
    description: 'Verify vault/index.json against disk: SHA-256 and size, <= 32 KB per file, SPDX license, zero-AI attestation (0 AI pixels, 0 AI samples) and promoted module pins.',
    inputSchema: { type: 'object', properties: {}, additionalProperties: false },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  {
    name: 'sakugra_submit_feedback',
    description: 'Save a local feedback ticket (nothing is sent anywhere): scrubbed of paths, env pairs and tokens, appended to the Sakugra config feedback.jsonl. Returns the entry plus a prefilled GitHub issue / mailto ticket. Only if the user explicitly opts in (coDirectorTrainingOptIn: true, default false), an anonymized id/number-only parameter tuple is also appended to codirector_training_tuples.jsonl and shown in the ticket; never images, video, audio, text or file names.',
    inputSchema: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: [...FEEDBACK_CATEGORIES] },
        rating: { type: 'integer', minimum: 1, maximum: 5 },
        summary: { type: 'string', maxLength: 140 },
        details: { type: 'string', maxLength: 4000 },
        diagnostics: { type: 'object' },
        coDirectorTrainingOptIn: { type: 'boolean', default: false, description: 'Set true only when the user explicitly agreed to share this rating plus parameterSnapshot to train the Sakugra Co-Director solver.' },
        parameterSnapshot: {
          type: 'object',
          properties: {
            cartridgeId: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
            rigPreset: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
            curveKnots: { type: 'array', items: { type: 'number' }, maxItems: 64 },
            dspParams: { type: 'object', additionalProperties: { type: 'number' }, maxProperties: 32 },
          },
          additionalProperties: false,
        },
        specialization: {
          type: 'object',
          description: 'Opt-in only (with coDirectorTrainingOptIn: true): the scene recipe diff for codirector_specialization.jsonl. Ids, numbers and a hash only.',
          properties: {
            intent: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
            cartridgeId: { type: 'string', pattern: '^[a-z][a-z0-9_]{0,63}$' },
            beforeParams: { type: 'object', additionalProperties: { type: 'number' }, maxProperties: 32 },
            afterParams: { type: 'object', additionalProperties: { type: 'number' }, maxProperties: 32 },
            provenanceTreeSha256: { type: 'string', pattern: '^[0-9a-f]{64}$' },
          },
          required: ['intent', 'beforeParams', 'afterParams'],
          additionalProperties: false,
        },
        replyTo: { type: 'string', maxLength: 254, description: 'Only when the user explicitly gave an address to be answered at; kept in the local file, never in the ticket.' },
      },
      required: ['category', 'rating', 'summary'],
      additionalProperties: false,
    },
    _meta: { ui: { visibility: ['model', 'app'] } },
  },
  ...MESH_IMPORT_MCP_TOOLS,
  ...XRAY_MCP_TOOLS,
  ...GLB_SPRITE_MCP_TOOLS,
  ...MCP_MUSIC_TOOLS,
];

export const ATELIER_CARD = [
  'SAKUGRA ATELIER · Copperplate Co-Director',
  'Style Packs (33 cartridges, new Pack F Optical & Poster) · Mocap -> Sprite · Director, Sound & Vault · Feedback',
  'Law: 0 AI pixels · 0 AI samples · >= 80% vault pull · S0-S5 sweeping, crispy sound · Gate 9 plate by eye',
  'Start: sakugra_plan_idea { idea } · sakugra_asset_pull_sheet { specs } · sakugra_motion_audio_plate {}',
].join('\n');
