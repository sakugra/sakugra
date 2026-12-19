/**
 * Unified Perspective 3D + 2D Hybrid Scene Graph contracts (`unifiedSceneTypes.ts`).
 * Pure TypeScript, zero `node:*` imports, LF-only, designed for effortless LLM authoring
 * and deterministic Zero-AI rendering (`ai_generated_pixels: 0`).
 */
import type { CompanionEnvironmentMode, Vec3 } from '@sakugra/contracts';

export type UnifiedPrimitiveShape =
  | 'box'
  | 'sphere'
  | 'ellipsoid'
  | 'cylinder'
  | 'cone'
  | 'torus'
  | 'capsule'
  | 'plane'
  | 'arch'
  | 'lathe'
  | 'tube'
  | 'prism';

export interface UnifiedMaterialSpec {
  readonly baseToneHex?: string;
  readonly metallic?: number;
  readonly roughness?: number;
  readonly emissiveHex?: string;
  readonly emissiveIntensity?: number;
  readonly partId?: number;
  readonly doubleSided?: boolean;
  readonly flatShaded?: boolean;
}

export interface UnifiedTransformKeyframe {
  readonly frame: number;
  readonly pos?: Vec3;
  readonly rotDeg?: Vec3;
  readonly scale?: Vec3 | number;
  readonly opacity?: number;
  readonly ease?: 'linear' | 'ease_in_out' | 'step' | 'spring';
}

export interface UnifiedNodeMotionSpec {
  readonly keyframes?: readonly UnifiedTransformKeyframe[];
  readonly c2Arc?: {
    readonly waypoints: readonly Vec3[];
    readonly startFrame?: number;
    readonly endFrame?: number;
    readonly settleFrames?: number;
    readonly orientToPath?: boolean;
  };
  readonly spinDegPerSec?: Vec3;
  readonly bob?: { readonly axis?: 'x' | 'y' | 'z'; readonly amp: number; readonly hz: number; readonly phase?: number };
  readonly beatPulseScale?: number;
}

export interface UnifiedNodeBase {
  readonly id: string;
  readonly parentId?: string;
  readonly visible?: boolean;
  readonly pos?: Vec3;
  readonly rotDeg?: Vec3;
  readonly scale?: Vec3 | number;
  readonly motion?: UnifiedNodeMotionSpec;
  readonly tags?: readonly string[];
}

export interface UnifiedPrimitiveNode extends UnifiedNodeBase {
  readonly kind: 'primitive';
  readonly shape: UnifiedPrimitiveShape;
  readonly size?: Vec3;
  readonly radius?: number;
  readonly innerRadius?: number;
  readonly height?: number;
  readonly segments?: number;
  readonly profile?: readonly (readonly [number, number])[];
  readonly path?: readonly Vec3[];
  readonly material?: UnifiedMaterialSpec;
}

export interface UnifiedMeshAssetNode extends UnifiedNodeBase {
  readonly kind: 'mesh_asset';
  readonly assetId: string;
  readonly material?: UnifiedMaterialSpec;
}

export interface UnifiedParticleFieldNode extends UnifiedNodeBase {
  readonly kind: 'particles';
  readonly count: number;
  readonly boundsMin: Vec3;
  readonly boundsMax: Vec3;
  readonly sizePx?: number;
  readonly colorHex?: string;
  readonly velocity?: Vec3;
  readonly turbulence?: number;
  readonly seed?: number;
  readonly additive?: boolean;
}

export interface UnifiedSvgPathSpec {
  readonly d?: string;
  readonly points?: readonly (readonly [number, number])[];
  readonly closed?: boolean;
  readonly fillHex?: string;
  readonly strokeHex?: string;
  readonly strokeWidth?: number;
  readonly opacity?: number;
}

export interface UnifiedSvgNode extends UnifiedNodeBase {
  readonly kind: 'svg';
  readonly zOrder?: 'back' | 'front';
  readonly normalizedCoords?: boolean;
  readonly paths: readonly UnifiedSvgPathSpec[];
}

export interface UnifiedTextNode extends UnifiedNodeBase {
  readonly kind: 'text';
  readonly text: string;
  readonly x: number;
  readonly y: number;
  readonly fontSize?: number;
  readonly style?: 'grotesk' | 'serif' | 'mono' | 'poster';
  readonly colorHex?: string;
  readonly align?: 'left' | 'center' | 'right';
  readonly maxWidth?: number;
  readonly tracking?: number;
  readonly backdropHex?: string;
  readonly backdropPad?: number;
  readonly safeZoneClamp?: boolean;
  readonly kinetic?: 'none' | 'typewriter' | 'pulse' | 'slide_up';
  readonly startFrame?: number;
  readonly endFrame?: number;
}

export type UnifiedSceneNode =
  | UnifiedPrimitiveNode
  | UnifiedMeshAssetNode
  | UnifiedParticleFieldNode
  | UnifiedSvgNode
  | UnifiedTextNode;

export interface UnifiedCameraKeyframe {
  readonly frame: number;
  readonly pos: Vec3;
  readonly target: Vec3;
  readonly fovDeg?: number;
  readonly rollDeg?: number;
  readonly ease?: 'linear' | 'ease_in_out' | 'step' | 'spring';
}

export interface UnifiedCameraSpec {
  readonly pos: Vec3;
  readonly target: Vec3;
  readonly up?: Vec3;
  readonly fovDeg?: number;
  readonly rollDeg?: number;
  readonly near?: number;
  readonly far?: number;
  readonly orbitDegPerSec?: number;
  readonly track?: readonly UnifiedCameraKeyframe[];
  readonly c2Arc?: {
    readonly waypoints: readonly Vec3[];
    readonly targetWaypoints?: readonly Vec3[];
    readonly startFrame?: number;
    readonly endFrame?: number;
    readonly settleFrames?: number;
  };
}

export interface UnifiedLightSpec {
  readonly id?: string;
  readonly kind: 'directional' | 'point' | 'spot' | 'rim' | 'ambient';
  readonly pos?: Vec3;
  readonly dir?: Vec3;
  readonly target?: Vec3;
  readonly colorHex?: string;
  readonly intensity?: number;
  readonly radius?: number;
  readonly coneDeg?: number;
  readonly castShadow?: boolean;
}

export interface UnifiedStyleSpec {
  readonly cartridgeId?: string;
  readonly detail?: number;
  readonly grit?: number;
  readonly environmentMode?: CompanionEnvironmentMode;
  readonly characterOnly?: boolean;
  readonly maskPartIds?: readonly number[];
  readonly bypassCartridge?: boolean;
  readonly lightDirOverride?: Vec3;
  readonly vfxPasses?: readonly Record<string, unknown>[];
}

export interface UnifiedSceneDoc {
  readonly schema: 'sakugra.scene/4.0';
  readonly id: string;
  readonly title?: string;
  readonly width: number;
  readonly height: number;
  readonly fps: number;
  readonly durationFrames: number;
  readonly seed: number;
  readonly mode?: 'sandbox' | 'ship';
  readonly backgroundHex?: string;
  readonly skyHorizonHex?: string;
  readonly groundGrid?: {
    readonly y: number;
    readonly spacing?: number;
    readonly extent?: number;
    readonly colorHex?: string;
  };
  readonly fog?: {
    readonly colorHex: string;
    readonly start: number;
    readonly end: number;
  };
  readonly camera: UnifiedCameraSpec;
  readonly lights: readonly UnifiedLightSpec[];
  readonly style: UnifiedStyleSpec;
  readonly nodes: readonly UnifiedSceneNode[];
  readonly audioSync?: {
    readonly bpm?: number;
    readonly beatFrames?: readonly number[];
    readonly dropFrame?: number;
  };
}

export interface UnifiedMeshAssetData {
  readonly id: string;
  readonly name: string;
  readonly positions: Float32Array;
  readonly normals: Float32Array;
  readonly uvs?: Float32Array;
  readonly vertexColors?: Uint8Array;
  readonly baseToneTexture?: { readonly width: number; readonly height: number; readonly rgba: Uint8Array };
  readonly indices: Uint32Array;
  readonly partIds: Uint8Array;
}

export interface NodeSpatialTelemetry {
  readonly id: string;
  readonly kind: UnifiedSceneNode['kind'];
  readonly visible: boolean;
  readonly screenBoxNorm: readonly [number, number, number, number] | null;
  readonly screenBoxPx: readonly [number, number, number, number] | null;
  readonly areaFrac: number;
  readonly visiblePixels: number;
  readonly projectedPixels: number;
  readonly occludedPct: number;
  readonly depthRange: readonly [number, number] | null;
  readonly worldAabb: { readonly min: Vec3; readonly max: Vec3 } | null;
  readonly clippedEdges: readonly ('left' | 'right' | 'top' | 'bottom' | 'near')[];
}

export interface AabbCollisionReport {
  readonly a: string;
  readonly b: string;
  readonly penetration: number;
}

export interface UnifiedSceneInspection {
  readonly frame: number;
  readonly width: number;
  readonly height: number;
  readonly negativeSpacePct: number;
  readonly subjectCoveragePct: number;
  readonly fgBgContrast: number;
  readonly nodes: readonly NodeSpatialTelemetry[];
  readonly collisions: readonly AabbCollisionReport[];
  readonly warnings: readonly string[];
}
