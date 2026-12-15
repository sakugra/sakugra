/**
 * Canonical Target Backend Contract (`Standalone` [default] | `Blender 5.3` | `Godot 4`).
 *
 * Sakugra runs natively in TypeScript + WebGL2 + WebCodecs with zero external software required.
 * Blender 5.3 and Godot 4 integrations are strictly opt-in targets so creators never see
 * forced Godot setup warnings or engine-specific export clutter by default.
 *
 * Pure TypeScript (zero Node/DOM imports).
 */
export type SakugraTargetBackend = 'standalone' | 'blender' | 'godot';

export const DEFAULT_TARGET_BACKEND: SakugraTargetBackend = 'standalone';

export const TARGET_BACKEND_IDS: readonly SakugraTargetBackend[] = ['standalone', 'blender', 'godot'] as const;

export const TARGET_BACKEND_STORAGE_KEY = 'sakugra.targetBackend';

export interface TargetBackendSpec {
  readonly id: SakugraTargetBackend;
  readonly label: string;
  readonly shortLabel: string;
  readonly tagline: string;
  readonly requiresExternalApp: boolean;
  readonly externalAppName: string | null;
  readonly universalExports: readonly string[];
  readonly extraSidecars: readonly string[];
  readonly suppressedExtensions: readonly string[];
  readonly suppressedNameTokens: readonly string[];
  readonly supportsLiveBridge: boolean;
  readonly supportsHeadlessCinema: boolean;
  readonly defaultExportPanelTitle: string;
}

const UNIVERSAL_EXPORTS: readonly string[] = [
  'base_tone.png',
  'normal.png',
  'boxes.json',
  'asset.glb',
  'section.html',
  'section.svg',
  'turnaround_60fps.mp4',
  'audio.wav',
  'provenance.json',
] as const;

const GODOT_SIDECAR_EXTENSIONS: readonly string[] = ['.tres', '.gdshader', '.tscn', '.godot'] as const;
const GODOT_SIDECAR_TOKENS: readonly string[] = ['memorystage', 'memory_stage', 'spriteframes'] as const;

export const TARGET_BACKEND_SPECS: Readonly<Record<SakugraTargetBackend, TargetBackendSpec>> = {
  standalone: {
    id: 'standalone',
    label: 'Standalone',
    shortLabel: 'Standalone',
    tagline: 'Zero external software — native TypeScript, WebGL2, WebCodecs MP4, PNG, GLB & SVG.',
    requiresExternalApp: false,
    externalAppName: null,
    universalExports: UNIVERSAL_EXPORTS,
    extraSidecars: [],
    suppressedExtensions: GODOT_SIDECAR_EXTENSIONS,
    suppressedNameTokens: GODOT_SIDECAR_TOKENS,
    supportsLiveBridge: false,
    supportsHeadlessCinema: false,
    defaultExportPanelTitle: 'Sprites & Universal Export',
  },
  blender: {
    id: 'blender',
    label: 'Blender 5.3',
    shortLabel: 'Blender 5.3',
    tagline: '3D artist pipeline — universal exports + Blender 5.3 scene/material script & headless Workbench.',
    requiresExternalApp: true,
    externalAppName: 'Blender 5.3',
    universalExports: UNIVERSAL_EXPORTS,
    extraSidecars: ['sakugra_blender_import.py', 'import_sakugra_scene.py'],
    suppressedExtensions: GODOT_SIDECAR_EXTENSIONS,
    suppressedNameTokens: GODOT_SIDECAR_TOKENS,
    supportsLiveBridge: true,
    supportsHeadlessCinema: true,
    defaultExportPanelTitle: 'Sprites & Universal Export',
  },
  godot: {
    id: 'godot',
    label: 'Godot 4',
    shortLabel: 'Godot 4',
    tagline: 'Opt-in game-dev target — universal exports + Godot 4 .tres, .gdshader & MemoryStage.',
    requiresExternalApp: true,
    externalAppName: 'Godot 4',
    universalExports: UNIVERSAL_EXPORTS,
    extraSidecars: ['sprite_frames.tres', 'cartridge.gdshader', 'memory_stage.json'],
    suppressedExtensions: [],
    suppressedNameTokens: [],
    supportsLiveBridge: false,
    supportsHeadlessCinema: true,
    defaultExportPanelTitle: 'Sprite & Godot Export',
  },
} as const;

/** Coerce arbitrary user/storage input to a valid `SakugraTargetBackend` (default `'standalone'`). */
export function normalizeTargetBackend(raw: unknown): SakugraTargetBackend {
  if (typeof raw !== 'string') return DEFAULT_TARGET_BACKEND;
  const clean = raw.trim().toLowerCase();
  if (clean === 'blender' || clean === 'blender-5.3' || clean === 'blender5.3') return 'blender';
  if (clean === 'godot' || clean === 'godot-4' || clean === 'godot4') return 'godot';
  return DEFAULT_TARGET_BACKEND;
}

/** True when `filePath` should be included in the export bundle for `target`. */
export function isSidecarAllowedForTarget(filePath: string, target: SakugraTargetBackend): boolean {
  const spec = TARGET_BACKEND_SPECS[target];
  const low = filePath.replace(/\\/g, '/').toLowerCase();
  const base = low.slice(low.lastIndexOf('/') + 1);
  for (const ext of spec.suppressedExtensions) {
    if (base.endsWith(ext)) return false;
  }
  for (const tok of spec.suppressedNameTokens) {
    if (base.includes(tok)) return false;
  }
  return true;
}
