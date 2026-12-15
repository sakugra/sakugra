/**
 * Plain JSON Schema + `outputSchema` tool definitions for the 7 §5.1 Sakugra Music MCP tools.
 * Split out of `mcpMusicTools.ts` so every module stays cleanly under 35 KB.
 */
import { COMFORT_PROFILE_IDS, SONIC_CARTRIDGE_IDS } from '@sakugra/contracts';
import type { McpToolWithMeta } from './mcpAppSurface.ts';
import { REFERENCE_PROFILE_SCHEMA } from './music/audit/referenceDistance.ts';

const sessionIdProp = { type: 'string', maxLength: 64 } as const;
const APP_META = { ui: { visibility: ['app'] } } as const;
const verifyRepeatAudioProp = { type: 'boolean', description: 'Render again and compare the canonical 24-bit master PCM.' } as const;
const musicRenderStatusProps = {
  gatePass: { type: 'boolean', description: 'Gate 9 verdict for the master.' },
  replayVerified: { type: ['boolean', 'null'], description: 'Whether replay matched, or null when replay was skipped.' },
} as const;

export const MCP_MUSIC_TOOLS: readonly McpToolWithMeta[] = [
  {
    name: 'sakugra_list_sonic_cartridges',
    description: 'List the available Sakugra Sonic Cartridges, optionally filtered to the paired pack for a visual cartridge.',
    inputSchema: {
      type: 'object',
      properties: { visualCartridgeId: { type: 'string' }, sessionId: sessionIdProp },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        kind: { type: 'string' },
        ok: { type: 'boolean' },
        sessionId: { type: 'string' },
        cartridges: { type: 'array', items: { type: 'object' } },
      },
      required: ['ok', 'cartridges'],
    },
    _meta: APP_META,
  },
  {
    name: 'sakugra_compose_score',
    description: 'Deterministically compose a frozen integer sakugra.score/1 from a feeling-first arc (<= 7 words), durationFrames, and seed. With no anchors, snapToPicture, visualCartridgeId or sonicCartridge it writes a standalone 8-bar tonal tune for dry piano, bass and drums (durationFrames 823..1920; tempo follows it) in a mood: classic, somber or aggressive (default seed mod 3). Passing any of those composes the picture cue form with hush, vacuum and drop.',
    inputSchema: {
      type: 'object',
      properties: {
        arc: { type: 'string', minLength: 1 },
        durationFrames: { type: 'integer', minimum: 240, maximum: 10800 },
        seed: { type: 'integer' },
        mood: { type: 'string', enum: ['classic', 'somber', 'aggressive'] },
        salt: { type: 'string', minLength: 1, maxLength: 128 },
        sonicCartridge: { type: 'string', enum: [...SONIC_CARTRIDGE_IDS], description: 'Sonic palette, including S-rave for the rave-hyperpop profile.' },
        visualCartridgeId: { type: 'string' },
        bpm: { type: 'number', minimum: 40, maximum: 220 },
        snapToPicture: { type: 'boolean' },
        anchors: { type: 'array', items: { type: 'object' } },
        takeRefs: { type: 'array', items: { type: 'object' } },
        variants: { type: 'integer', minimum: 1, maximum: 5 },
        sessionId: sessionIdProp,
      },
      required: ['arc', 'durationFrames', 'seed'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        scoreRef: { type: 'string' },
        scoreSha256: { type: 'string' },
        salt: { type: 'string' },
        summary: { type: 'object' },
        lint: { type: 'array', items: { type: 'object' } },
        pullSheet: { type: 'object' },
      },
      required: ['ok', 'scoreRef', 'scoreSha256', 'salt', 'summary', 'lint', 'pullSheet'],
    },
    _meta: APP_META,
  },
  {
    name: 'sakugra_arrange_score',
    description: 'Apply typed intent operations (moveDrop, setSectionEnergy, swapInstrument, regenerate, lock, unlock, setTempo, setVacuum, mute) to a cached Score. No raw note writes.',
    inputSchema: {
      type: 'object',
      properties: {
        scoreRef: { type: 'string', minLength: 1 },
        ops: { type: 'array', minItems: 1, maxItems: 32, items: { type: 'object' } },
        sessionId: sessionIdProp,
      },
      required: ['scoreRef', 'ops'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        scoreRef: { type: 'string' },
        scoreSha256: { type: 'string' },
        diff: { type: 'object' },
      },
      required: ['ok', 'scoreRef', 'scoreSha256', 'diff'],
    },
    _meta: APP_META,
  },
  {
    name: 'sakugra_render_audio',
    description: 'Render a deterministic 48 kHz master + 6 stems + AV timeline + Gate 9 sight plate + Receipt 1.1.0 + compact 3 s preview WAV.',
    inputSchema: {
      type: 'object',
      properties: {
        scoreRef: { type: 'string' },
        score: { type: 'object' },
        profile: { type: 'string', enum: ['master', 'social'] },
        stems: { type: 'boolean' },
        bits: { type: 'integer', enum: [16, 24] },
        verifyRepeatAudio: verifyRepeatAudioProp,
        sessionId: sessionIdProp,
      },
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        renderRef: { type: 'string' },
        ...musicRenderStatusProps,
        masterUri: { type: 'string' },
        stemUris: { type: 'array', items: { type: 'string' } },
        timelineRef: { type: 'string' },
        pcmSha256: { type: 'string' },
        lufs: { type: 'number' },
        truePeakDbtp: { type: 'number' },
        gates: { type: 'array', items: { type: 'object' } },
        plateUri: { type: ['string', 'null'] },
        receiptUri: { type: 'string' },
        merkleRoot: { type: 'string' },
        previewAudioBase64: { type: 'string' },
      },
      required: ['ok', 'gatePass', 'replayVerified', 'renderRef', 'masterUri', 'timelineRef', 'pcmSha256', 'lufs', 'truePeakDbtp', 'gates', 'receiptUri', 'merkleRoot'],
    },
    _meta: APP_META,
  },
  {
    name: 'sakugra_audit_mix',
    description: 'Inspect Gate 9 on a cached render and return ArrangeOp fixes. Optionally compare its acoustic aggregates to a local reference WAV or an aggregate profile.',
    inputSchema: {
      type: 'object',
      properties: {
        renderRef: { type: 'string', minLength: 1 },
        profile: { type: 'string', enum: [...COMFORT_PROFILE_IDS, ...SONIC_CARTRIDGE_IDS] },
        cartridgeId: { type: 'string', enum: [...SONIC_CARTRIDGE_IDS] },
        referenceWavPath: { type: 'string', minLength: 1, description: 'Read a reference WAV inside the project or configured export root.' },
        referenceProfile: REFERENCE_PROFILE_SCHEMA,
        sessionId: sessionIdProp,
      },
      required: ['renderRef'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        gates: { type: 'array', items: { type: 'object' } },
        ...musicRenderStatusProps,
        fixes: { type: 'array', items: { type: 'object' } },
        plateUri: { type: ['string', 'null'] },
        sonicProfile: { type: 'string' },
        acousticSight: { type: 'object' },
        referenceDistance: {
          type: 'object',
          properties: {
            deltas: REFERENCE_PROFILE_SCHEMA,
            distanceScore: { type: 'number', minimum: 0 },
            status: { type: 'object', additionalProperties: { enum: ['match', 'low', 'high'] } },
            fixHints: { type: 'array', items: { type: 'object' } },
          },
          required: ['deltas', 'distanceScore', 'status', 'fixHints'],
        },
      },
      required: ['ok', 'gatePass', 'replayVerified', 'gates', 'fixes'],
    },
    _meta: APP_META,
  },
  {
    name: 'sakugra_explain_sample',
    description: 'Explain exactly what is sounding at a frame or sample: bar, beat, section, active tracks with vault IDs/licenses/origins, ducking, limiter GR, and bar Merkle leaf.',
    inputSchema: {
      type: 'object',
      properties: {
        renderRef: { type: 'string', minLength: 1 },
        frame: { type: 'integer', minimum: 0 },
        sample: { type: 'integer', minimum: 0 },
        sessionId: sessionIdProp,
      },
      required: ['renderRef'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        bar: { type: 'integer' },
        beat: { type: 'integer' },
        section: { type: 'string' },
        active: { type: 'array', items: { type: 'object' } },
        duckCdB: { type: 'integer' },
        limiterGrCdB: { type: 'integer' },
        merkleLeaf: { type: 'string' },
      },
      required: ['ok', 'bar', 'beat', 'section', 'active', 'duckCdB', 'limiterGrCdB', 'merkleLeaf'],
    },
    _meta: APP_META,
  },
  {
    name: 'sakugra_render_music_video',
    description: 'Render a picture-locked music video (FLAC master + AAC social, or audio-only when skipVideo is true) with Receipt 1.1.0 and Callable Recipe v2.',
    inputSchema: {
      type: 'object',
      properties: {
        score: { type: 'object' },
        scoreRef: { type: 'string' },
        visualCartridgeId: { type: 'string', minLength: 1 },
        subject: { type: 'string' },
        aspect: { type: 'string', enum: ['9:16', '16:9', '1:1', '4:3'] },
        profile: { type: 'string', enum: ['master', 'social'] },
        outDir: { type: 'string' },
        skipVideo: { type: 'boolean' },
        verifyRepeatAudio: verifyRepeatAudioProp,
        sessionId: sessionIdProp,
      },
      required: ['visualCartridgeId'],
      additionalProperties: false,
    },
    outputSchema: {
      type: 'object',
      properties: {
        ok: { type: 'boolean' },
        mp4Uri: { type: ['string', 'null'] },
        ...musicRenderStatusProps,
        masterUri: { type: 'string' },
        timelineRef: { type: 'string' },
        receiptUri: { type: 'string' },
        hashes: { type: 'object' },
        recipeV2: { type: 'object' },
      },
      required: ['ok', 'gatePass', 'replayVerified', 'masterUri', 'timelineRef', 'receiptUri', 'hashes', 'recipeV2'],
    },
    _meta: APP_META,
  },
];
