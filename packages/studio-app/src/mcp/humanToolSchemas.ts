import { COMPANION_ENVIRONMENT_MODES, SAKUGRA_WORKFLOW_KINDS, STAGE_GATE_IDS, STYLE_CARTRIDGES, type SketchLayerKind } from '@sakugra/contracts';
import { HUMAN_ASPECTS } from '../humanProofRender.ts';
import { SAKUGRA_APP_RESOURCE_URI } from '../mcpAppHtml.ts';

const ASPECTS = HUMAN_ASPECTS;
export const SKETCH_MODES: Readonly<Record<string, SketchLayerKind>> = { silhouette_3d: 'silhouette', redline_fix: 'redline_fix', pose_guide: 'gesture_bone' };
export const IMPORT_KINDS = ['mesh', 'blender', 'mocap', 'audio', 'take'] as const;
export const EXPORT_FORMATS = ['png', 'mp4', 'export_sequence', 'sprite_sheet', 'music_video', 'audio_stems', 'midi', 'glb', 'obj'] as const;

const str = { type: 'string' } as const;
const dial = { type: 'number', minimum: 0, maximum: 100 } as const;
const VIEWER_META: Record<string, unknown> = {
  ui: { resourceUri: SAKUGRA_APP_RESOURCE_URI },
  'com.google.antigravity/ui': {
    entrypoints: [
      { type: 'aux_pane', title: 'Sakugra Atelier' },
      { type: 'global', title: 'Sakugra Atelier' },
    ],
  },
};

const sessionIdProp = { type: 'string', maxLength: 64, description: 'Thread session id. Call sakugra_viewer once to open the single per-thread live preview tab, then pass the same sessionId on all follow-up Sakugra tools so updates stream in place without opening extra tabs.' } as const;
const pickOf = (values: readonly string[]): Record<string, unknown> => ({ type: 'string', enum: [...values] });
const tool = (
  name: string,
  description: string,
  properties: Record<string, unknown>,
  required: string[] = [],
  _meta?: Record<string, unknown>,
) => ({
  name,
  description,
  inputSchema: { type: 'object', properties, ...(required.length ? { required } : {}), additionalProperties: false } as Record<string, unknown>,
  ...(_meta ? { _meta } : {}),
});

export const HUMAN_MCP_TOOLS = [
  tool('sakugra_create', 'Start a new piece from an idea. Makes a faithful Take A and a bolder Take B to choose between and streams live into the per-thread preview.', {
    idea: { type: 'string', minLength: 1 }, workflow: pickOf(SAKUGRA_WORKFLOW_KINDS), style: { type: 'string', description: 'Style id or code such as B10.' },
    aspect: pickOf(Object.keys(ASPECTS)), grit: dial, sketchDoc: { type: 'object' }, soundBrief: { type: 'object', description: 'Music for the piece: { arc, mood?, durationFrames?, seed? } writes a standalone tune (classic, somber or aggressive). Add sonicCartridge, anchors or snapToPicture for a picture cue with a drop.' }, sessionId: sessionIdProp,
  }, ['idea']),
  tool('sakugra_adjust', 'Change the current piece using the words the user said, for example "moodier wet night" or "less busy".', {
    shotId: str, instruction: { type: 'string', minLength: 1 }, pick: pickOf(['A', 'B']), grit: dial, detail: dial,
    environmentMode: pickOf(COMPANION_ENVIRONMENT_MODES), cartridgeId: pickOf(STYLE_CARTRIDGES.map((c) => c.id)), sessionId: sessionIdProp,
  }, ['instruction']),
  tool('sakugra_sketch', 'Send drawn strokes: a shape to build from, red marks showing what to fix, or a pose guide.', {
    sketchDoc: { type: 'object' }, strokes: { type: 'array', items: { type: 'object' } }, mode: pickOf(Object.keys(SKETCH_MODES)), craftAssist: dial, note: str, sessionId: sessionIdProp,
  }),
  tool('sakugra_approve', 'Lock the current stage and move on. Only call this when the user says they are happy.', {
    pick: pickOf(['A', 'B']), stage: pickOf(STAGE_GATE_IDS), note: str, sessionId: sessionIdProp,
  }),
  tool('sakugra_import', 'Bring in outside material: a 3D model, the Blender link, a motion capture plan, a sound file, or a human music take.', {
    kind: pickOf(IMPORT_KINDS), path: { type: 'string', description: 'File path inside the project.' }, idea: str, mode: pickOf(['hand', 'face', 'full_body']),
    take: { type: 'object', description: 'Human take payload (tap, hum, curve, conduct, clicked_notes, or mocapStep). For MIDI, use kind "midi" with either base64 or a project-local path and optional authorship ("human" or "midi_import").' }, sessionId: sessionIdProp,
  }, ['kind']),
  tool('sakugra_export', 'Save the finished output with proof that it holds zero AI pixels, C2PA Content Credentials, and a readability check.', {
    format: pickOf(EXPORT_FORMATS), assetId: str, filmDoc: { type: 'object', description: 'Optional FilmDoc timeline for mp4.' }, exactCpuProof: { type: 'boolean' }, name: str, profile: pickOf(['master', 'social']), receiptMode: pickOf(['standard', 'social-safe']), skipVideo: { type: 'boolean' }, verifyRepeatAudio: { type: 'boolean' }, sessionId: sessionIdProp,
    width: { type: 'integer', minimum: 64, maximum: 1920, description: 'MP4 frame width in pixels (even).' },
    height: { type: 'integer', minimum: 64, maximum: 1920, description: 'MP4 frame height in pixels (even).' },
    fps: { type: 'integer', minimum: 1, maximum: 60, description: 'Still MP4 frames per second (default 60).' },
    durationSec: { type: 'number', minimum: 0.1, maximum: 120, description: 'Still MP4 length in seconds (default 6).' },
    bpm: { type: 'number', minimum: 40, maximum: 240, description: 'Still MP4 tempo of the Sakugra sound bed (default 120).' },
    sequence: { type: 'object', description: 'Optional CinemaSequenceDoc for export_sequence.' },
    verticalCutdown: { type: ['boolean', 'object'], description: 'Also render 9:16 smart safe-zone vertical cutdown MP4.' },
    workers: { type: 'integer', minimum: 1, maximum: 32, description: 'Parallel render worker count for export_sequence.' },
    explodedProofPack: { type: 'boolean', description: 'Emit 4-pass exploded proof pack PNGs for export_sequence.' },
  }, ['format']),
  tool(
    'sakugra_viewer',
    'Open or check the attached per-thread Sakugra Atelier Live Preview tab. All arguments are optional.',
    { action: pickOf(['open', 'status', 'mode']), uiMode: pickOf(['viewer', 'workbench']), sessionId: sessionIdProp },
    [],
    VIEWER_META,
  ),
];
