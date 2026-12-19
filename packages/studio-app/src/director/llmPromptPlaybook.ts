/**
 * Prompt-First MCP playbook: the deterministic directing constitution sent as `initialize.instructions`,
 * plus the five `prompts/list` / `prompts/get` templates. Pure strings; no I/O.
 */
import { DETAIL_DEFAULT, DETAIL_STOPS } from '@sakugra/contracts';

export const SAKUGRA_MCP_INSTRUCTIONS = [
  'SAKUGRA ATELIER · Co-Director constitution (deterministic, Zero-AI pixels & audio).',
  '16 DEFAULT-SURFACE TOOLS (zero hidden barriers):',
  '  CORE VERBS: sakugra_viewer { action: "open", sessionId } (call ONCE per thread, reuse sessionId everywhere), sakugra_create, sakugra_adjust, sakugra_sketch, sakugra_approve (only on explicit user yes), sakugra_import, sakugra_export (png/mp4/glb/obj + C2PA + exactCpuProof).',
  '  LLM STUDIO: sakugra_catalog (33 cartridges, 7 sonic, 69 vault assets, pull sheet, live schemas), sakugra_scene (stateful 3D/2D scene graph, Take A/B/C forks, persistent SDF/OBJ/GLB assets), sakugra_eval (sandboxed detMath JS + buildFrame 60fps animation + inline SDF/SVG/type).',
  '  FEEDBACK & AUDIO: sakugra_render (still, contact_sheet, 12f microburst, 4-pass AOV peel, ab_wipe, film_frame), sakugra_inspect (per-node 2D screen boxes, occlusion %, clipping, 3D AABB collisions, Gate 10, debug overlay), sakugra_audio (compose/beat-sync/render/SoundFont/Gate 9).',
  '  NATIVE FX & BLENDER: sakugra_vfx (8 AOV looks + characterOnly, 3 optics, 7 operators, 4 cel cards), sakugra_rig (WAV/phoneme wet lip-sync, C2 arcs, AABB clearance), sakugra_blender (probe, inspect_scene, exec_recipe, stylize_aovs, multi-shard RDNA 4 safe use_hiprt=False, <= 32 shaders).',
  'DISCOVERY FIRST: call sakugra_catalog { action: "schema", topic: "scene" | "eval_sdk" | "sdf_prop" } before inventing fields; call sakugra_inspect after staging to verify framing before exporting.',
  'STAGE LOOP: open viewer -> create/eval/scene -> render contact_sheet + inspect -> adjust until liked -> approve ONLY on user yes -> export.',
  'ADVANCED (also callable directly or under SAKUGRA_MCP_SURFACE=full): sakugra_direct { prompt } one-shot; read its llmCoaching.',
  `DETAIL 0..100 (default ${DETAIL_DEFAULT}) compiles to 5 stops:`,
  ...DETAIL_STOPS.map((s, i) => `  ${s.from}..${(DETAIL_STOPS[i + 1]?.from ?? 101) - 1} ${s.label}: ${s.promptDirective}`),
  '  detail >= 70 auto-runs the 2x Sobel edge-tangent ink upscaler.',
  '  A detail set by the user in Studio (detailUpdatedBy "user") wins unless overrideUserDetail: true is requested.',
  '',
  'STYLES vs EDITS: a Style is one of 33 cartridges (A01-F33), picked once per shot (all 33 have dedicated CPU + WebGL2 kernels).',
  '  4-Tier Roster: route 60fps 3D motion to Tier-A cinema_60fps heroes; keep poster cutouts on stills/cards and Tier-C as 1-2 accents.',
  '  Edits (detail, passPeel, aspect, environmentMode, characterOnly) tune that shot; never stack cartridges to "edit".',
  '  Restraint Law: 1 hero cartridge + at most 1-2 accents, >= 22% subject-masked negative space, 4-frame settle.',
  '  Blenderless hard-surface props: call sakugra_scene { action: "import_asset", assetKind: "sdf_prop" } or sakugra_eval scene.addSdf().',
  '  Echo whyWeTrimmedThis to the user whenever the guard trims a request.',
  '',
  'GROUP E MOTION PRIORITY: E21-E25 (liminal / dark / spatial) are motion-first.',
  '  Block choreography, camera and 12-frame microburst (sakugra_render { action: "microburst" }) before full MP4 renders.',
  '',
  'VAULT 80/20: run sakugra_catalog { action: "vault", specs } or sakugra_audio { action: "pull_sheet", specs } before building assets.',
  '  >= 80% vault staging, <= 20% bespoke, no substitute past +-300 cents, no impersonation.',
  '',
  'SOUND S0-S5 + GATE 9: sound is sweeping and crispy (S0 silence -> S5 hit).',
  '  sakugra_audio { action: "gate9_plate" } (or sakugra_import { kind: "audio" }) writes acoustic_sight_plate.png; judge by eye.',
  '  LUFS / dBTP numbers alone never pass Gate 9.',
  '',
  'ZERO-AI PIXEL LAW: every plate is deterministic 3D-to-2D rig / shader / mocap output.',
  '  Never import, request or describe diffusion or AI-generated pixels or samples.',
  '  Every export ships a SHA-256 receipt + C2PA Content Credentials with ai_generated_pixels 0.',
].join('\n');

export interface SakugraPromptArg {
  readonly name: string;
  readonly description: string;
  readonly required?: boolean;
}

interface SakugraPromptTemplate {
  readonly name: string;
  readonly title: string;
  readonly description: string;
  readonly arguments: readonly SakugraPromptArg[];
  readonly render: (a: Record<string, string>) => string;
}

const TEMPLATES: readonly SakugraPromptTemplate[] = [
  {
    name: 'sakugra-direct-shot',
    title: 'Direct one shot',
    description: 'Plan, render and verify one shot from a sentence with sakugra_direct.',
    arguments: [
      { name: 'idea', description: 'What the shot should show and feel like.', required: true },
      { name: 'aspect', description: '9:16, 16:9, 1:1 or 4:3.' },
    ],
    render: (a) =>
      `Call sakugra_direct with { prompt: ${JSON.stringify(a.idea ?? '')}${a.aspect ? `, aspect: ${JSON.stringify(a.aspect)}` : ''} }. ` +
      'Show me the image, name the cartridge and detail stop, quote whyWeTrimmedThis if anything was trimmed, and offer the first nextSuggestedPrompts entry.',
  },
  {
    name: 'sakugra-restyle-blender',
    title: 'Restyle the active Blender frame',
    description: 'Press the frame last pushed over the Blender bridge through one Style Cartridge.',
    arguments: [
      { name: 'cartridgeId', description: 'Style Cartridge id (sakugra_list_cartridges).', required: true },
      { name: 'detail', description: 'Detail 0..100.' },
    ],
    render: (a) =>
      `Call sakugra_direct with { prompt: "restyle the active Blender frame", subject: "active_blender", cartridgeId: ${JSON.stringify(a.cartridgeId ?? '')}${a.detail ? `, detail: ${Number(a.detail)}` : ''} }. ` +
      'If no frame is pushed yet, tell me to push a PNG from the Sakugra Blender add-on first. Keep exactly one hero cartridge.',
  },
  {
    name: 'sakugra-tune-detail',
    title: 'Tune detail',
    description: 'Re-render the last idea at a new Detail value and compare stops.',
    arguments: [
      { name: 'idea', description: 'The idea to re-render.', required: true },
      { name: 'detail', description: 'Detail 0..100 (>= 70 runs the 2x ink upscaler).', required: true },
    ],
    render: (a) =>
      `Call sakugra_direct with { prompt: ${JSON.stringify(a.idea ?? '')}, detail: ${Number(a.detail ?? DETAIL_DEFAULT)} }. ` +
      'If llmCoaching.detailSource is "user", the Studio slider won: say so and ask before retrying with overrideUserDetail: true. Report the stop and whether the plate was upscaled.',
  },
  {
    name: 'sakugra-exploded-proof',
    title: 'Exploded pass proof',
    description: 'Walk the four pass peels (base tone, normals & shadow, cloth keypose, cartridge print) for one shot.',
    arguments: [{ name: 'idea', description: 'The shot to prove.', required: true }],
    render: (a) =>
      `For passPeel in base_tone, normals_shadow, cloth_keypose, cartridge_print: call sakugra_direct with { prompt: ${JSON.stringify(a.idea ?? '')}, passPeel } and keep the same cartridge each time. ` +
      'Then call sakugra_verify_provenance on the last receipt and list the four sha256 values with ai_generated_pixels 0.',
  },
  {
    name: 'sakugra-sound-gate9',
    title: 'Sound Gate 9 audit',
    description: 'Pull-sheet the sound, then audit the mix with the Gate 9 acoustic sight plate.',
    arguments: [{ name: 'wavRelPath', description: 'Repo-relative WAV to audit (default: the cinema mix).' }],
    render: (a) =>
      'Run sakugra_asset_pull_sheet for the needed sounds (>= 80% vault, <= 20% bespoke). ' +
      `Then call sakugra_motion_audio_plate with ${a.wavRelPath ? `{ wavRelPath: ${JSON.stringify(a.wavRelPath)} }` : '{}'}, open acoustic_sight_plate.png and judge S0-S5 sweep and crispness by eye. Numbers alone never pass.`,
  },
];

/** `prompts/list` entries. */
export const SAKUGRA_MCP_PROMPTS = TEMPLATES.map(({ name, title, description, arguments: args }) => ({ name, title, description, arguments: args }));

/** `prompts/get` result, or `null` for an unknown name / a missing required argument. */
export function getSakugraPrompt(name: string, rawArgs: unknown = {}): { description: string; messages: { role: 'user'; content: { type: 'text'; text: string } }[] } | null {
  const t = TEMPLATES.find((p) => p.name === name);
  const args = typeof rawArgs === 'object' && rawArgs !== null ? (rawArgs as Record<string, unknown>) : {};
  const a = Object.fromEntries(Object.entries(args).filter(([, v]) => typeof v === 'string' || typeof v === 'number').map(([k, v]) => [k, String(v)]));
  if (!t || t.arguments.some((x) => x.required && !a[x.name])) return null;
  return { description: t.description, messages: [{ role: 'user', content: { type: 'text', text: t.render(a) } }] };
}
