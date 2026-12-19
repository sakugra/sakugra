/**
 * On-demand discovery and progressive schema disclosure for LLM agents (`sakugra_catalog`).
 * Eliminates blind `{ "type": "object" }` hallucination and keeps the default MCP tool catalog lean.
 */
import {
  CARTRIDGE_ROSTER_ENTRIES,
  STYLE_CARTRIDGES,
} from '@sakugra/contracts';
import {
  ANIME_CEL_CARD_KINDS,
  VFX_OPERATOR_IDS,
  VFX_OPTICAL_IDS,
  VFX_STYLE_LOOK_IDS,
} from '@sakugra/cinema-gpu';
import { VAULT_CATALOG, buildAssetPullSheet, type AssetPullSpec } from '@sakugra/asset-vault';
import { ALL_SONIC_CARTRIDGES } from '../music/cartridges/index.ts';
import type { McpToolResult } from '../mcpToolsSpec.ts';

const SCHEMA_DOCS: Record<string, { summary: string; typescript: string; example: Record<string, unknown> }> = {
  scene: {
    summary: 'Unified 3D Perspective + 2D Vector/Typography SceneDoc (`sakugra.scene/4.0`). All nodes share one Z-buffer and stream into all 33 Style Cartridges.',
    typescript: [
      'interface UnifiedSceneDoc {',
      '  schema: "sakugra.scene/4.0"; id: string; title?: string;',
      '  width: number; height: number; fps: number; durationFrames: number; seed: number;',
      '  mode?: "sandbox" | "ship"; // sandbox = free iteration, ship = strict Gate 9/10 QA',
      '  backgroundHex?: string; skyHorizonHex?: string;',
      '  groundGrid?: { y: number; spacing?: number; extent?: number; colorHex?: string };',
      '  fog?: { colorHex: string; start: number; end: number };',
      '  camera: { pos: [x,y,z]; target: [x,y,z]; fovDeg?: number; rollDeg?: number; orbitDegPerSec?: number; track?: { frame: number; pos: Vec3; target: Vec3; fovDeg?: number; ease?: "linear"|"ease_in_out"|"step"|"spring" }[]; c2Arc?: { waypoints: Vec3[]; targetWaypoints?: Vec3[]; settleFrames?: number } };',
      '  lights: { kind: "directional"|"point"|"spot"|"rim"|"ambient"; dir?: Vec3; pos?: Vec3; target?: Vec3; colorHex?: string; intensity?: number; radius?: number; coneDeg?: number }[];',
      '  style: { cartridgeId?: string; detail?: number; grit?: number; environmentMode?: "dry_rag"|"wet_night"|"raking_torch"; characterOnly?: boolean; maskPartIds?: number[]; bypassCartridge?: boolean };',
      '  nodes: (PrimitiveNode | MeshAssetNode | ParticleNode | SvgNode | TextNode)[];',
      '}',
    ].join('\n'),
    example: {
      action: 'create',
      scene: {
        schema: 'sakugra.scene/4.0',
        id: 'lantern_arch',
        title: 'Lantern Under Arch',
        width: 720,
        height: 540,
        fps: 30,
        durationFrames: 60,
        seed: 42,
        mode: 'sandbox',
        backgroundHex: '#12151E',
        skyHorizonHex: '#2A3347',
        groundGrid: { y: 0, spacing: 1, colorHex: '#4A5D7A' },
        camera: { pos: [0.6, 1.35, 4.4], target: [0, 0.9, 0], fovDeg: 40, orbitDegPerSec: 12 },
        lights: [
          { kind: 'directional', dir: [-0.45, 0.7, 0.55], colorHex: '#FFF1D6', intensity: 1.1 },
          { kind: 'point', pos: [0, 1.05, 0.2], colorHex: '#FF6B35', intensity: 1.8, radius: 4.5 },
          { kind: 'rim', dir: [0.6, 0.4, -0.7], colorHex: '#7CC6FF', intensity: 0.7 },
        ],
        style: { cartridgeId: 'risograph_2ink', detail: 65, grit: 20 },
        nodes: [
          { kind: 'primitive', id: 'arch', shape: 'arch', pos: [0, 0, -0.6], size: [2.2, 2.4, 0.6], material: { baseToneHex: '#CFC7B8', partId: 1 } },
          { kind: 'primitive', id: 'lantern', shape: 'sphere', pos: [0, 1.05, 0], radius: 0.24, material: { baseToneHex: '#FF8C42', emissiveHex: '#FF5A26', emissiveIntensity: 0.9, partId: 4 }, motion: { bob: { axis: 'y', amp: 0.08, hz: 1.0 } } },
          { kind: 'particles', id: 'embers', count: 140, boundsMin: [-1.5, 0.1, -1.2], boundsMax: [1.5, 2.5, 1.0], colorHex: '#FFCA7A', sizePx: 2, velocity: [0.05, 0.45, 0] },
          { kind: 'text', id: 'title', text: 'LANTERN GATE', x: 0.5, y: 0.06, fontSize: 24, style: 'serif', colorHex: '#F7F3EA', align: 'center', backdropHex: '#141311' },
        ],
      },
    },
  },
  eval_sdk: {
    summary: 'Sandboxed deterministic creative JS runtime (`sakugra_eval`). Zero I/O, `Math` bound to `detMath`, seeded PRNG, fluent `scene` builder, and optional `buildFrame(t, frame, ctx)` for 60fps MP4 rendering.',
    typescript: [
      '// Injected globals: sakugra, scene, frame, t, fps, durationFrames, width, height, seed, Math (detMath)',
      '// Option A (static or keyframed): mutate `scene` directly (returns scene.build())',
      '// Option B (procedural per-frame animation): declare `function buildFrame(t, frame, ctx) { ... return ctx.scene.build(); }`',
      '// Fluent methods on `scene`: .meta(), .bg(), .grid(), .fog(), .camera(), .light(), .style(),',
      '//   .addBox(), .addSphere(), .addEllipsoid(), .addCylinder(), .addCone(), .addTorus(), .addCapsule(),',
      '//   .addPlane(), .addArch(), .addLathe(), .addTube(), .addPrism(), .addSdf(recipe), .addMesh(assetId),',
      '//   .addParticles(), .addSvg(paths), .addText(text, opts)',
    ].join('\n'),
    example: {
      code: [
        'function buildFrame(t, frame, ctx) {',
        '  const s = ctx.scene.bg("#121318", "#222938").grid(0, 0.8, "#3B4C66")',
        '    .camera({ pos: [Math.sin(t * 0.8) * 3.8, 1.5, Math.cos(t * 0.8) * 3.8], target: [0, 0.9, 0], fovDeg: 40 })',
        '    .light({ kind: "directional", dir: [-0.5, 0.7, 0.5], colorHex: "#FFF4DF", intensity: 1.1 })',
        '    .style({ cartridgeId: "dore_engraving", detail: 65 });',
        '  s.addArch({ id: "gate", pos: [0, 0, 0], size: [2.0, 2.2, 0.5], color: "#D6CFC0", partId: 1 });',
        '  for (let i = 0; i < 6; i++) {',
        '    const a = t * 1.4 + (i / 6) * Math.PI * 2;',
        '    s.addTorus({ id: `ring_${i}`, pos: [Math.cos(a) * 0.7, 1.0 + Math.sin(a * 2) * 0.15, Math.sin(a) * 0.7], radius: 0.18, innerRadius: 0.04, rotDeg: [frame * 3, i * 45, 0], color: "#D6361F", partId: 4 });',
        '  }',
        '  s.addText("ORBITAL STUDY", { x: 0.5, y: 0.06, fontSize: 22, style: "serif", backdropHex: "#141311" });',
        '  return s.build();',
        '}',
      ].join('\n'),
      fps: 30,
      durationFrames: 48,
    },
  },
  sdf_prop: {
    summary: 'Deterministic CSG/SDF voxel Dual Contouring prop recipe (`sdfForge`). Compiles into a persistent reusable mesh asset inside `sakugra_scene` (`import_asset`) or `sakugra_eval` (`scene.addSdf`).',
    typescript: [
      'interface SdfPropRecipe {',
      '  id: string; gridResolution?: number; // 32..96',
      '  bounds?: [Vec3, Vec3];',
      '  root: { op: "union"|"bevel_edges"|"engrave"|"shell"|"mirror_x"|"array_radial"; children?: SdfNode[]; child?: SdfNode; radius?: number } |',
      '        { op: "cylinder"; radius: number; radiusTop?: number; height: number; sides?: number; translate?: Vec3; rotateDeg?: Vec3; material?: 1|2|3|4|5|6 } |',
      '        { op: "rrect_prism"; halfSize?: Vec3; size?: Vec3; cornerRadius?: number; translate?: Vec3; rotateDeg?: Vec3; material?: 1|2|3|4|5|6 } |',
      '        { op: "lathe"; profile: [number, number][]; facets?: number; translate?: Vec3; material?: 1|2|3|4|5|6 } |',
      '        { op: "capsule"|"tube_sweep"|"foliage_tuft"; ... };',
      '}',
    ].join('\n'),
    example: {
      action: 'import_asset',
      assetKind: 'sdf_prop',
      assetId: 'brass_lantern',
      sdfRecipe: {
        id: 'brass_lantern',
        gridResolution: 48,
        bounds: [[-0.8, -0.8, -0.8], [0.8, 0.8, 0.8]],
        root: {
          op: 'union',
          children: [
            { op: 'cylinder', radius: 0.28, height: 0.56, sides: 8, material: 4 },
            { op: 'rrect_prism', halfSize: [0.42, 0.06, 0.42], cornerRadius: 0.025, translate: [0, 0.34, 0], material: 2 },
            { op: 'rrect_prism', halfSize: [0.34, 0.06, 0.34], cornerRadius: 0.025, translate: [0, -0.34, 0], material: 2 },
          ],
        },
      },
    },
  },
  vfx: {
    summary: 'Declarative deterministic AOV VFX pass graph (`VfxPassNode[]`) for `sakugra_vfx`.',
    typescript: [
      'type VfxPassNode =',
      `  | { kind: "aov_style"; look: ${VFX_STYLE_LOOK_IDS.map((x) => JSON.stringify(x)).join('|')}; characterOnly?: boolean; intensity?: number }`,
      `  | { kind: "optical"; effect: ${VFX_OPTICAL_IDS.map((x) => JSON.stringify(x)).join('|')}; intensity?: number; frame?: number }`,
      `  | { kind: "operator"; op: ${VFX_OPERATOR_IDS.map((x) => JSON.stringify(x)).join('|')}; intensity?: number; frame?: number }`,
      `  | { kind: "cel_card"; card: ${ANIME_CEL_CARD_KINDS.map((x) => JSON.stringify(x)).join('|')}; anchorX?: number; anchorY?: number; radiusPx?: number };`,
    ].join('\n'),
    example: {
      passes: [
        { kind: 'aov_style', look: 'cel_halftone', characterOnly: true, intensity: 0.9 },
        { kind: 'optical', effect: 'minidv_2000s', intensity: 0.45, frame: 12 },
        { kind: 'cel_card', card: 'cel_slash', anchorX: 0.55, anchorY: 0.45, radiusPx: 140 },
      ],
    },
  },
  audio: {
    summary: 'Deterministic 48 kHz Float64 score composer, beat-marker sync, SoundFont bridge, and Gate 9 Acoustic Sight Plate (`sakugra_audio`).',
    typescript: [
      'type AudioAction = "compose" | "arrange" | "render" | "gate9_plate" | "pull_sheet" | "soundfont_render";',
      '// compose: { action: "compose", arc: "<= 7 words", mood?: "classic"|"somber"|"aggressive", sonicCartridge?: "S-A1".."S-F1"|"S-rave", snapToPicture?: boolean, durationFrames?: number, seed?: number }',
      '// render: { action: "render", scoreRef?: string } -> auto-syncs beatFrames & dropFrame to active sakugra_scene!',
    ].join('\n'),
    example: {
      action: 'compose',
      arc: 'cold rain, held breath, brass release',
      sonicCartridge: 'S-B1',
      snapToPicture: true,
      durationFrames: 900,
      seed: 2718,
    },
  },
  blender: {
    summary: 'Live Blender 5.3 RDNA 4 safe orchestrator (`use_hiprt=False`, `<= 32` shader audit), live scene inspection, procedural `bpy` recipe execution, and 5-pass AOV Sakugra stylization (`sakugra_blender`).',
    typescript: [
      'type BlenderAction = "probe" | "plan_shards" | "render_shards" | "inspect_scene" | "exec_recipe" | "stylize_aovs";',
      '// inspect_scene: { action: "inspect_scene", blendPath: "out/scene.blend" } -> objects, AABBs, camera, shader count audit',
      '// exec_recipe: { action: "exec_recipe", pythonCode: "import bpy...", outDir: "out/bl", renderFrame?: 1, engine?: "eevee_next"|"cycles_hip"|"cycles_cpu" }',
      '// stylize_aovs: { action: "stylize_aovs", beautyPath: "...", normalPath?: "...", depthPath?: "...", charMaskPath?: "...", cartridgeId?: "B06", characterOnly?: true }',
    ].join('\n'),
    example: {
      action: 'stylize_aovs',
      beautyPath: 'out/driving_home_rain_v3/beauty.png',
      cartridgeId: 'B06',
      characterOnly: true,
    },
  },
};

export function handleSakugraCatalog(args: Record<string, unknown>): McpToolResult {
  const action = String(args.action ?? 'cartridges');
  const query = typeof args.query === 'string' ? args.query.trim().toLowerCase() : '';
  const group = typeof args.group === 'string' ? args.group.trim().toUpperCase() : '';

  if (action === 'cartridges') {
    const tierById = new Map(CARTRIDGE_ROSTER_ENTRIES.map((e) => [e.id, e.rosterTier]));
    const items = STYLE_CARTRIDGES.filter((c) => {
      if (group && !c.group.toUpperCase().startsWith(group)) return false;
      if (query && !(`${c.id} ${c.shortCode} ${c.title} ${c.group} ${c.kernel}`).toLowerCase().includes(query)) return false;
      return true;
    }).map((c) => ({
      id: c.id,
      code: c.shortCode.split(' ')[0],
      title: c.title,
      group: c.group,
      kernel: c.kernel,
      rosterTier: tierById.get(c.id) ?? 'tier_a_cinema_60fps',
      accentHex: c.accentHex,
      paletteRamp: c.paletteRamp,
    }));
    const text = `Catalog: ${items.length} Style Cartridge(s)${group ? ` in group ${group}` : ''}. Pass cartridgeId or short code (e.g. "B06", "risograph_2ink") into sakugra_scene, sakugra_eval, or sakugra_create.`;
    return { content: [{ type: 'text', text }], structured: { kind: 'catalog_cartridges', ok: true, count: items.length, cartridges: items } };
  }

  if (action === 'sonic') {
    const items = ALL_SONIC_CARTRIDGES.map((c) => ({
      id: c.id,
      title: c.title,
      group: c.group,
      tempo: c.tempo,
      modes: c.modes,
      mixProfile: c.mixProfile,
      spaceEffect: c.spaceEffect,
      pairs: c.pairs,
    }));
    return {
      content: [{ type: 'text', text: `Catalog: ${items.length} Sonic Cartridges (S-A1..S-F1, S-rave) + standalone moods (classic, somber, aggressive).` }],
      structured: { kind: 'catalog_sonic', ok: true, count: items.length, sonicCartridges: items, standaloneMoods: ['classic', 'somber', 'aggressive'] },
    };
  }

  if (action === 'vault') {
    const includeAliases = args.includeLegacyAliases === true;
    const specs = Array.isArray(args.specs) ? (args.specs as AssetPullSpec[]) : null;
    if (specs && specs.length > 0) {
      const sheet = buildAssetPullSheet(specs);
      return {
        content: [{ type: 'text', text: `Pull sheet: ${sheet.ok ? 'PASS' : 'BLOCKED'} (${sheet.stagingPct}% vault staged, ${sheet.vault_gaps.length} gap(s), ${sheet.rejected.length} rejected).` }],
        structured: { kind: 'catalog_pull_sheet', ok: true, sheet },
      };
    }
    const items = VAULT_CATALOG.filter((a) => {
      if (!includeAliases && a.tags.includes('legacy_alias')) return false;
      if (query && !(`${a.id} ${a.domain} ${a.category} ${a.provides.join(' ')} ${a.summary}`).toLowerCase().includes(query)) return false;
      return true;
    }).map((a) => ({
      id: a.id,
      domain: a.domain,
      category: a.category,
      provides: a.provides,
      summary: a.summary,
    }));
    return {
      content: [{ type: 'text', text: `Catalog: ${items.length} Premade Vault asset(s) (0 AI pixels/samples). Pass specs: [{ need }] to run an 80/20 pull sheet.` }],
      structured: { kind: 'catalog_vault', ok: true, count: items.length, assets: items },
    };
  }

  if (action === 'primitives') {
    const catalog = {
      shapes3d: ['box', 'sphere', 'ellipsoid', 'cylinder', 'cone', 'torus', 'capsule', 'plane', 'arch', 'lathe', 'tube', 'prism'],
      nodeKinds: ['primitive', 'mesh_asset', 'particles', 'svg', 'text'],
      lightKinds: ['directional', 'point', 'spot', 'rim', 'ambient'],
      cameraFeatures: ['pos', 'target', 'fovDeg', 'rollDeg', 'orbitDegPerSec', 'track (keyframes)', 'c2Arc (Catmull-Rom spline + settle)'],
      textStyles: ['grotesk', 'serif', 'mono', 'poster'],
      textKinetics: ['none', 'typewriter', 'pulse', 'slide_up'],
      svgCommands: ['M', 'm', 'L', 'l', 'H', 'h', 'V', 'v', 'Q', 'q', 'C', 'c', 'Z', 'z'],
      vfxLooks: [...VFX_STYLE_LOOK_IDS],
      vfxOptics: [...VFX_OPTICAL_IDS],
      vfxOperators: [...VFX_OPERATOR_IDS],
      vfxCelCards: [...ANIME_CEL_CARD_KINDS],
    };
    return {
      content: [{ type: 'text', text: 'Catalog: 12 3D primitives, 5 node kinds, 5 light kinds, SVG Bezier commands, 4 text styles, and full VFX pass roster.' }],
      structured: { kind: 'catalog_primitives', ok: true, ...catalog },
    };
  }

  if (action === 'schema') {
    const topic = String(args.topic ?? 'scene');
    const doc = SCHEMA_DOCS[topic];
    if (!doc) {
      return {
        isError: true,
        content: [{ type: 'text', text: `Unknown schema topic "${topic}". Choose one of: ${Object.keys(SCHEMA_DOCS).join(', ')}.` }],
        structured: { ok: false, topics: Object.keys(SCHEMA_DOCS) },
      };
    }
    return {
      content: [{ type: 'text', text: `${doc.summary}\n\n\`\`\`ts\n${doc.typescript}\n\`\`\`\n\nWorking example:\n\`\`\`json\n${JSON.stringify(doc.example, null, 2)}\n\`\`\`` }],
      structured: { kind: 'catalog_schema', ok: true, topic, ...doc },
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Unknown catalog action "${action}". Use cartridges, sonic, vault, primitives, or schema.` }],
    structured: { ok: false },
  };
}
