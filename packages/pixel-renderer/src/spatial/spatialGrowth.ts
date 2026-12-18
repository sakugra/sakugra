/**
 * System 1: Subject-Agnostic Procedural 3D Spatial Growth Engine.
 *
 * Generates deterministic 3D structural graphs snapped onto architectural or voxel grids
 * (`cantilever_scaffold`, `crystal_lattice`, `branching_voxel`) and evaluates smooth,
 * overshoot-settled growth states plus live hierarchical 3D bounding clusters.
 * Pure TS, zero `node:*`, `detMath` + `Xoshiro128` only.
 */
import {
  TAU, Xoshiro128, clamp01, cos, sin, smoothstep,
  type Vec3,
} from '@sakugra/contracts';

export type SpatialArchetype = 'cantilever_scaffold' | 'crystal_lattice' | 'branching_voxel';

export type SpatialMemberKind =
  | 'anchor_pad'
  | 'pylon'
  | 'beam'
  | 'cantilever'
  | 'brace'
  | 'tension_tip'
  | 'crystal_core'
  | 'crystal_facet'
  | 'trunk'
  | 'branch'
  | 'canopy';

export interface SpatialNode {
  readonly id: number;
  readonly parentId: number | null;
  readonly clusterId: string;
  readonly position: Vec3;
  /** Full cuboid dimensions [sx, sy, sz] in world units. */
  readonly size: Vec3;
  readonly generation: number;
  /** Normalized growth activation threshold in [0, 1]. */
  readonly birthAt: number;
  /** Structural stress or energy ratio in [0, 1]. */
  readonly stress01: number;
  /** Engineering stress readout (kPa or MPa scaled) for telemetry overlays. */
  readonly stressKpa: number;
  /** Base emissive intensity in [0, 1]. */
  readonly emissive01: number;
  readonly kind: SpatialMemberKind;
  /** Higher values win node-ID label placement when culling overlapping telemetry labels. */
  readonly labelPriority: number;
}

export interface SpatialClusterSpec {
  readonly id: string;
  readonly tag: string;
  readonly generation: number;
  readonly memberIds: readonly number[];
}

export interface SpatialGrowthGraph {
  readonly archetype: SpatialArchetype;
  readonly seed: number;
  readonly groundY: number;
  readonly nodes: readonly SpatialNode[];
  readonly clusters: readonly SpatialClusterSpec[];
  readonly boundsMin: Vec3;
  readonly boundsMax: Vec3;
}

export interface SpatialGrowthSpec {
  readonly archetype: SpatialArchetype;
  readonly seed: number;
  readonly groundY?: number;
  /** Overall scale multiplier in world units. Default 1. */
  readonly scale?: number;
  /** Structural density multiplier in [0.5, 1.5]. Default 1. */
  readonly density?: number;
}

export interface EvaluatedSpatialNode {
  readonly node: SpatialNode;
  /** Animated growth scale in [0, 1.08] with crisp settle overshoot. */
  readonly scale01: number;
  /** Animated emissive glow in [0, 2.0] boosted by beat & climax pulses. */
  readonly liveEmissive01: number;
  /** Live stress reading in kPa modulated subtly by beat load surges. */
  readonly liveStressKpa: number;
}

export interface EvaluatedSpatialCluster {
  readonly id: string;
  readonly tag: string;
  readonly generation: number;
  readonly min: Vec3;
  readonly max: Vec3;
  readonly activeCount: number;
  readonly totalCount: number;
  readonly meanStress01: number;
  readonly peakStressKpa: number;
  readonly stability01: number;
  readonly reveal01: number;
}

export interface EvaluatedSpatialGrowth {
  readonly growth01: number;
  readonly activeNodes: readonly EvaluatedSpatialNode[];
  readonly activeClusters: readonly EvaluatedSpatialCluster[];
  readonly totalActiveStressKpa: number;
  readonly locked: boolean;
}

interface MutableCluster {
  id: string;
  tag: string;
  generation: number;
  memberIds: number[];
}

class GraphBuilder {
  readonly nodes: SpatialNode[] = [];
  private readonly clusters = new Map<string, MutableCluster>();
  readonly scale: number;
  readonly groundY: number;

  constructor(scale: number, groundY: number) {
    this.scale = scale;
    this.groundY = groundY;
  }

  ensureCluster(id: string, tag: string, generation: number): void {
    if (!this.clusters.has(id)) {
      this.clusters.set(id, { id, tag, generation, memberIds: [] });
    }
  }

  addNode(spec: Omit<SpatialNode, 'id'>): number {
    const id = this.nodes.length;
    const s = this.scale;
    const pos: Vec3 = [
      spec.position[0] * s,
      this.groundY + (spec.position[1] - this.groundY) * s,
      spec.position[2] * s,
    ];
    const size: Vec3 = [spec.size[0] * s, spec.size[1] * s, spec.size[2] * s];
    this.nodes.push({ ...spec, id, position: pos, size });
    const cluster = this.clusters.get(spec.clusterId);
    if (cluster) cluster.memberIds.push(id);
    return id;
  }

  finalize(archetype: SpatialArchetype, seed: number): SpatialGrowthGraph {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    for (const n of this.nodes) {
      const hx = n.size[0] * 0.5, hy = n.size[1] * 0.5, hz = n.size[2] * 0.5;
      if (n.position[0] - hx < minX) minX = n.position[0] - hx;
      if (n.position[1] - hy < minY) minY = n.position[1] - hy;
      if (n.position[2] - hz < minZ) minZ = n.position[2] - hz;
      if (n.position[0] + hx > maxX) maxX = n.position[0] + hx;
      if (n.position[1] + hy > maxY) maxY = n.position[1] + hy;
      if (n.position[2] + hz > maxZ) maxZ = n.position[2] + hz;
    }
    if (!Number.isFinite(minX)) {
      minX = minY = minZ = 0;
      maxX = maxY = maxZ = 0;
    }
    return {
      archetype,
      seed,
      groundY: this.groundY,
      nodes: this.nodes,
      clusters: [...this.clusters.values()],
      boundsMin: [minX, minY, minZ],
      boundsMax: [maxX, maxY, maxZ],
    };
  }
}

/** Snap a scalar to an architectural voxel module grid. */
const snap = (v: number, step: number): number => Math.round(v / step) * step;

/**
 * Debut Archetype: Brutalist Architectural Scaffolding & Cantilevers.
 *
 * Two asymmetrical concrete-cobalt pylons erupt from ground footing pads, throw stepped
 * cantilevered slab decks and diagonal tension braces across the void, lock together via
 * a mid-level sky-bridge, and finish with a high-load crowning cantilever span glowing
 * with vermilion structural stress nodes.
 */
function buildCantileverScaffold(seed: number, scale: number, groundY: number, density: number): SpatialGrowthGraph {
  const rng = new Xoshiro128(seed >>> 0);
  const g = new GraphBuilder(scale, groundY);
  const voxel = 0.24;

  g.ensureCluster('pylon_west', 'PYLON-W01', 0);
  g.ensureCluster('pylon_east', 'PYLON-E02', 0);
  g.ensureCluster('cantilever_west', 'CANTILEVER-03', 1);
  g.ensureCluster('sky_bridge', 'SPAN-BRIDGE-04', 2);
  g.ensureCluster('truss_east', 'TRUSS-E05', 2);
  g.ensureCluster('crown_cantilever', 'CROWN-SPAN-06', 3);

  const addSteppedRun = (opts: {
    start: Vec3;
    end: Vec3;
    steps: number;
    clusterId: string;
    parentId: number | null;
    kind: SpatialMemberKind;
    generation: number;
    birthStart: number;
    birthEnd: number;
    size: Vec3;
    stressStart: number;
    stressEnd: number;
    emissiveStart: number;
    emissiveEnd: number;
    labelEvery?: number;
  }): number => {
    let parent = opts.parentId;
    const steps = Math.max(1, Math.round(opts.steps * density));
    for (let i = 0; i < steps; i++) {
      const u = steps === 1 ? 1 : i / (steps - 1);
      const px = snap(opts.start[0] + (opts.end[0] - opts.start[0]) * u, voxel * 0.5);
      const py = groundY + Math.max(opts.size[1] * 0.5, snap((opts.start[1] - groundY) + (opts.end[1] - opts.start[1]) * u, voxel * 0.5));
      const pz = snap(opts.start[2] + (opts.end[2] - opts.start[2]) * u, voxel * 0.5);
      const stress01 = clamp01(opts.stressStart + (opts.stressEnd - opts.stressStart) * u);
      const emissive01 = clamp01(opts.emissiveStart + (opts.emissiveEnd - opts.emissiveStart) * u);
      const birthAt = clamp01(opts.birthStart + (opts.birthEnd - opts.birthStart) * u);
      const labelPriority =
        i === steps - 1 ? 0.95 :
          (opts.labelEvery && i % opts.labelEvery === 0 ? 0.6 + stress01 * 0.3 : 0.15 + stress01 * 0.2);
      parent = g.addNode({
        parentId: parent,
        clusterId: opts.clusterId,
        position: [px, py, pz],
        size: opts.size,
        generation: opts.generation,
        birthAt,
        stress01,
        stressKpa: Math.round(140 + stress01 * 840 + rng.range(-18, 18)),
        emissive01,
        kind: opts.kind,
        labelPriority,
      });
    }
    return parent!;
  };

  // 1. Primary West Brutalist Pylon (hero mass, left-of-center)
  const westFootX = -1.65;
  const westFootZ = -0.35;
  const westPad = g.addNode({
    parentId: null,
    clusterId: 'pylon_west',
    position: [westFootX, groundY + 0.08, westFootZ],
    size: [1.12, 0.16, 0.96],
    generation: 0,
    birthAt: 0.01,
    stress01: 0.25,
    stressKpa: 310,
    emissive01: 0.12,
    kind: 'anchor_pad',
    labelPriority: 0.9,
  });

  // Twin vertical shafts forming a split brutalist concrete core
  const westShaftA = addSteppedRun({
    start: [westFootX - 0.22, groundY + 0.24, westFootZ - 0.14],
    end: [westFootX - 0.22, groundY + 3.45, westFootZ - 0.14],
    steps: 15,
    clusterId: 'pylon_west',
    parentId: westPad,
    kind: 'pylon',
    generation: 0,
    birthStart: 0.03,
    birthEnd: 0.27,
    size: [0.34, 0.26, 0.34],
    stressStart: 0.2,
    stressEnd: 0.62,
    emissiveStart: 0.05,
    emissiveEnd: 0.28,
    labelEvery: 4,
  });
  addSteppedRun({
    start: [westFootX + 0.24, groundY + 0.24, westFootZ + 0.16],
    end: [westFootX + 0.24, groundY + 3.1, westFootZ + 0.16],
    steps: 13,
    clusterId: 'pylon_west',
    parentId: westPad,
    kind: 'pylon',
    generation: 0,
    birthStart: 0.05,
    birthEnd: 0.28,
    size: [0.28, 0.25, 0.28],
    stressStart: 0.22,
    stressEnd: 0.56,
    emissiveStart: 0.06,
    emissiveEnd: 0.24,
    labelEvery: 5,
  });

  // Horizontal structural tie-collars on West Pylon
  for (let level = 0; level < 3; level++) {
    const y = groundY + 0.95 + level * 0.95;
    g.addNode({
      parentId: westShaftA,
      clusterId: 'pylon_west',
      position: [westFootX, y, westFootZ],
      size: [0.96, 0.16, 0.78],
      generation: 1,
      birthAt: 0.12 + level * 0.07,
      stress01: 0.45 + level * 0.12,
      stressKpa: 460 + level * 110,
      emissive01: 0.22 + level * 0.1,
      kind: 'beam',
      labelPriority: 0.72,
    });
  }

  // 2. Secondary East Pylon (closer to camera right, asymmetric counterbalance)
  const eastFootX = 1.95;
  const eastFootZ = 0.55;
  const eastPad = g.addNode({
    parentId: null,
    clusterId: 'pylon_east',
    position: [eastFootX, groundY + 0.08, eastFootZ],
    size: [0.98, 0.16, 0.88],
    generation: 0,
    birthAt: 0.08,
    stress01: 0.22,
    stressKpa: 285,
    emissive01: 0.14,
    kind: 'anchor_pad',
    labelPriority: 0.88,
  });

  const eastShaft = addSteppedRun({
    start: [eastFootX, groundY + 0.24, eastFootZ],
    end: [eastFootX, groundY + 2.55, eastFootZ],
    steps: 12,
    clusterId: 'pylon_east',
    parentId: eastPad,
    kind: 'pylon',
    generation: 0,
    birthStart: 0.11,
    birthEnd: 0.34,
    size: [0.34, 0.24, 0.34],
    stressStart: 0.24,
    stressEnd: 0.68,
    emissiveStart: 0.08,
    emissiveEnd: 0.32,
    labelEvery: 4,
  });

  // Flanking steel buttress leg on East Pylon
  addSteppedRun({
    start: [eastFootX + 0.85, groundY + 0.18, eastFootZ + 0.45],
    end: [eastFootX + 0.12, groundY + 1.92, eastFootZ + 0.06],
    steps: 9,
    clusterId: 'pylon_east',
    parentId: eastPad,
    kind: 'brace',
    generation: 1,
    birthStart: 0.18,
    birthEnd: 0.38,
    size: [0.22, 0.2, 0.22],
    stressStart: 0.35,
    stressEnd: 0.72,
    emissiveStart: 0.15,
    emissiveEnd: 0.45,
    labelEvery: 4,
  });

  // 3. Dramatic West Cantilever Wing (shoots far left & slightly forward over the plaza)
  const westDeckTip = addSteppedRun({
    start: [westFootX - 0.35, groundY + 2.25, westFootZ + 0.05],
    end: [westFootX - 2.35, groundY + 2.35, westFootZ + 0.72],
    steps: 11,
    clusterId: 'cantilever_west',
    parentId: westShaftA,
    kind: 'cantilever',
    generation: 1,
    birthStart: 0.25,
    birthEnd: 0.52,
    size: [0.32, 0.22, 0.56],
    stressStart: 0.42,
    stressEnd: 0.92,
    emissiveStart: 0.18,
    emissiveEnd: 0.82,
    labelEvery: 3,
  });
  // Diagonal under-truss supporting the west cantilever
  addSteppedRun({
    start: [westFootX - 0.28, groundY + 1.05, westFootZ + 0.1],
    end: [westFootX - 1.85, groundY + 2.22, westFootZ + 0.56],
    steps: 9,
    clusterId: 'cantilever_west',
    parentId: westShaftA,
    kind: 'brace',
    generation: 2,
    birthStart: 0.30,
    birthEnd: 0.54,
    size: [0.2, 0.2, 0.24],
    stressStart: 0.5,
    stressEnd: 0.85,
    emissiveStart: 0.2,
    emissiveEnd: 0.65,
    labelEvery: 4,
  });
  // Glowing tension sensor tip on west cantilever
  g.addNode({
    parentId: westDeckTip,
    clusterId: 'cantilever_west',
    position: [westFootX - 2.45, groundY + 2.42, westFootZ + 0.78],
    size: [0.24, 0.34, 0.24],
    generation: 2,
    birthAt: 0.53,
    stress01: 0.96,
    stressKpa: 948,
    emissive01: 1.0,
    kind: 'tension_tip',
    labelPriority: 1.0,
  });

  // 4. Mid-Level Suspended Sky-Bridge linking West & East Pylons
  const bridgeEnd = addSteppedRun({
    start: [westFootX + 0.35, groundY + 1.85, westFootZ + 0.08],
    end: [eastFootX - 0.25, groundY + 1.98, eastFootZ - 0.06],
    steps: 16,
    clusterId: 'sky_bridge',
    parentId: westShaftA,
    kind: 'beam',
    generation: 2,
    birthStart: 0.32,
    birthEnd: 0.62,
    size: [0.3, 0.2, 0.44],
    stressStart: 0.48,
    stressEnd: 0.84,
    emissiveStart: 0.22,
    emissiveEnd: 0.68,
    labelEvery: 4,
  });
  // Suspended under-chord truss ribs below the sky-bridge
  for (let k = 0; k < 5; k++) {
    const u = (k + 1) / 6;
    const bx = westFootX + 0.35 + (eastFootX - westFootX - 0.6) * u;
    const bz = westFootZ + 0.08 + (eastFootZ - westFootZ - 0.14) * u;
    const sag = sin(u * TAU * 0.5) * 0.42;
    g.addNode({
      parentId: bridgeEnd,
      clusterId: 'sky_bridge',
      position: [snap(bx, voxel * 0.5), groundY + 1.88 - sag, snap(bz, voxel * 0.5)],
      size: [0.18, 0.26, 0.22],
      generation: 2,
      birthAt: 0.40 + u * 0.22,
      stress01: 0.58 + sag * 0.7,
      stressKpa: Math.round(580 + sag * 540),
      emissive01: 0.45 + sag * 0.9,
      kind: k === 2 ? 'tension_tip' : 'brace',
      labelPriority: k === 2 ? 0.96 : 0.65,
    });
  }

  // 5. East Stepped Outrigger Truss (juts forward-right into foreground perspective)
  const eastOutTip = addSteppedRun({
    start: [eastFootX + 0.12, groundY + 2.45, eastFootZ + 0.05],
    end: [eastFootX + 1.48, groundY + 2.95, eastFootZ - 0.68],
    steps: 10,
    clusterId: 'truss_east',
    parentId: eastShaft,
    kind: 'cantilever',
    generation: 2,
    birthStart: 0.44,
    birthEnd: 0.68,
    size: [0.28, 0.2, 0.38],
    stressStart: 0.52,
    stressEnd: 0.9,
    emissiveStart: 0.28,
    emissiveEnd: 0.88,
    labelEvery: 3,
  });
  // Secondary vertical spire rising off east outrigger
  addSteppedRun({
    start: [eastFootX + 0.78, groundY + 2.68, eastFootZ - 0.32],
    end: [eastFootX + 0.78, groundY + 3.82, eastFootZ - 0.32],
    steps: 6,
    clusterId: 'truss_east',
    parentId: eastOutTip,
    kind: 'brace',
    generation: 3,
    birthStart: 0.56,
    birthEnd: 0.72,
    size: [0.2, 0.22, 0.2],
    stressStart: 0.65,
    stressEnd: 0.95,
    emissiveStart: 0.4,
    emissiveEnd: 0.95,
    labelEvery: 3,
  });
  g.addNode({
    parentId: eastOutTip,
    clusterId: 'truss_east',
    position: [eastFootX + 1.56, groundY + 3.04, eastFootZ - 0.74],
    size: [0.22, 0.3, 0.22],
    generation: 3,
    birthAt: 0.69,
    stress01: 0.94,
    stressKpa: 924,
    emissive01: 1.0,
    kind: 'tension_tip',
    labelPriority: 0.98,
  });

  // 6. Climax Crowning Cantilever Span (erupts from top of West Pylon across center void to lock at climax!)
  const crownStart = addSteppedRun({
    start: [westFootX, groundY + 3.45, westFootZ],
    end: [westFootX + 0.35, groundY + 4.32, westFootZ - 0.12],
    steps: 5,
    clusterId: 'crown_cantilever',
    parentId: westShaftA,
    kind: 'pylon',
    generation: 3,
    birthStart: 0.58,
    birthEnd: 0.70,
    size: [0.36, 0.24, 0.36],
    stressStart: 0.68,
    stressEnd: 0.86,
    emissiveStart: 0.38,
    emissiveEnd: 0.72,
    labelEvery: 2,
  });
  // Main colossal crowning cantilever beam sweeping dramatically rightward across center sky
  const crownTip = addSteppedRun({
    start: [westFootX + 0.25, groundY + 4.28, westFootZ - 0.1],
    end: [1.55, groundY + 4.48, 0.22],
    steps: 15,
    clusterId: 'crown_cantilever',
    parentId: crownStart,
    kind: 'cantilever',
    generation: 3,
    birthStart: 0.66,
    birthEnd: 0.88,
    size: [0.34, 0.26, 0.64],
    stressStart: 0.72,
    stressEnd: 1.0,
    emissiveStart: 0.5,
    emissiveEnd: 1.0,
    labelEvery: 3,
  });
  // Upper tension gantry ribs + glowing ember tips along the crown span
  for (let i = 0; i < 6; i++) {
    const u = i / 5;
    const cx = (westFootX + 0.3) + (1.55 - (westFootX + 0.3)) * u;
    const cz = (westFootZ - 0.1) + (0.22 - (westFootZ - 0.1)) * u;
    g.addNode({
      parentId: crownTip,
      clusterId: 'crown_cantilever',
      position: [snap(cx, voxel * 0.5), groundY + 4.66 + u * 0.24, snap(cz, voxel * 0.5)],
      size: [0.18, 0.34, 0.18],
      generation: 3,
      birthAt: 0.76 + u * 0.16,
      stress01: 0.84 + u * 0.16,
      stressKpa: Math.round(860 + u * 160),
      emissive01: 0.75 + u * 0.25,
      kind: i >= 4 ? 'tension_tip' : 'brace',
      labelPriority: i === 5 ? 1.0 : 0.74,
    });
  }
  // Dramatic counterweight fin shooting back-left from crown
  addSteppedRun({
    start: [westFootX - 0.22, groundY + 4.24, westFootZ - 0.14],
    end: [westFootX - 1.48, groundY + 4.02, westFootZ - 0.76],
    steps: 7,
    clusterId: 'crown_cantilever',
    parentId: crownStart,
    kind: 'cantilever',
    generation: 3,
    birthStart: 0.74,
    birthEnd: 0.90,
    size: [0.28, 0.22, 0.36],
    stressStart: 0.68,
    stressEnd: 0.92,
    emissiveStart: 0.42,
    emissiveEnd: 0.88,
    labelEvery: 3,
  });

  return g.finalize('cantilever_scaffold', seed);
}

/**
 * Reusable Archetype 2: Hex/Stepped Mineral Crystal Lattice.
 */
function buildCrystalLattice(seed: number, scale: number, groundY: number, density: number): SpatialGrowthGraph {
  const rng = new Xoshiro128(seed >>> 0);
  const g = new GraphBuilder(scale, groundY);
  const spireCount = Math.max(4, Math.round(7 * density));
  for (let s = 0; s < spireCount; s++) {
    const cid = `spire_${s}`;
    g.ensureCluster(cid, `LATTICE-0${s + 1}`, s < 2 ? 0 : 1);
    const angle = (s / spireCount) * TAU + rng.range(-0.22, 0.22);
    const radius = s === 0 ? 0 : rng.range(0.55, 1.85);
    const tilt = s === 0 ? 0.08 : rng.range(0.18, 0.48);
    const height = s === 0 ? 3.8 : rng.range(1.8, 3.2);
    const steps = Math.max(5, Math.round(10 * density));
    let parent: number | null = null;
    for (let i = 0; i < steps; i++) {
      const u = i / (steps - 1);
      const px = cos(angle) * (radius + u * height * tilt);
      const py = groundY + 0.18 + u * height;
      const pz = sin(angle) * (radius + u * height * tilt);
      const w = 0.42 * (1 - u * 0.55);
      parent = g.addNode({
        parentId: parent,
        clusterId: cid,
        position: [px, py, pz],
        size: [w, 0.34, w],
        generation: s === 0 ? 0 : 1,
        birthAt: clamp01(0.05 + (s / spireCount) * 0.35 + u * 0.52),
        stress01: clamp01(0.25 + u * 0.75),
        stressKpa: Math.round(220 + u * 760),
        emissive01: clamp01(0.18 + u * 0.82),
        kind: u > 0.75 ? 'crystal_facet' : 'crystal_core',
        labelPriority: u > 0.8 ? 0.95 : 0.35,
      });
    }
  }
  return g.finalize('crystal_lattice', seed);
}

/**
 * Reusable Archetype 3: Generic 3D Voxel Branching Structure.
 */
function buildBranchingVoxel(seed: number, scale: number, groundY: number, density: number): SpatialGrowthGraph {
  const rng = new Xoshiro128(seed >>> 0);
  const g = new GraphBuilder(scale, groundY);
  const voxel = 0.22;
  g.ensureCluster('core_stem', 'STEM-00', 0);
  g.ensureCluster('limb_a', 'BRANCH-01', 1);
  g.ensureCluster('limb_b', 'BRANCH-02', 1);
  g.ensureCluster('canopy_crown', 'CANOPY-03', 2);

  const grow = (
    origin: Vec3,
    dir: Vec3,
    len: number,
    depth: number,
    parentId: number | null,
    birthStart: number,
    clusterId: string,
  ): void => {
    const steps = Math.max(3, Math.round(len / voxel * density));
    let parent = parentId;
    let cur: Vec3 = [origin[0], origin[1], origin[2]];
    for (let i = 0; i < steps; i++) {
      const u = i / Math.max(1, steps - 1);
      cur = [
        snap(cur[0] + dir[0] * voxel, voxel * 0.5),
        Math.max(groundY + voxel * 0.5, snap(cur[1] + dir[1] * voxel, voxel * 0.5)),
        snap(cur[2] + dir[2] * voxel, voxel * 0.5),
      ];
      const birthAt = clamp01(birthStart + u * (0.24 - depth * 0.04));
      const stress01 = clamp01(depth * 0.32 + u * 0.38);
      parent = g.addNode({
        parentId: parent,
        clusterId,
        position: cur,
        size: [voxel, voxel, voxel],
        generation: depth,
        birthAt,
        stress01,
        stressKpa: Math.round(100 + stress01 * 720),
        emissive01: clamp01(depth * 0.3 + u * 0.55),
        kind: depth === 0 ? 'trunk' : depth === 1 ? 'branch' : 'canopy',
        labelPriority: i === steps - 1 ? 0.9 : 0.25,
      });
    }
    if (depth >= 2) return;
    const childCount = depth === 0 ? 3 : 2;
    for (let c = 0; c < childCount; c++) {
      const yaw = (c / childCount) * TAU + rng.range(-0.45, 0.45);
      const nextDir: Vec3 = [
        dir[0] * 0.35 + cos(yaw) * 0.78,
        0.55 + rng.range(0.05, 0.38),
        dir[2] * 0.35 + sin(yaw) * 0.78,
      ];
      const nextCluster = depth === 0 ? (c % 2 === 0 ? 'limb_a' : 'limb_b') : 'canopy_crown';
      grow(cur, nextDir, len * 0.72, depth + 1, parent, clamp01(birthStart + 0.24), nextCluster);
    }
  };

  grow([0, groundY + voxel * 0.5, 0], [0, 1, 0], 1.5, 0, null, 0.02, 'core_stem');
  return g.finalize('branching_voxel', seed);
}

/** Generate a deterministic 3D spatial growth graph for any supported archetype. */
export function generateSpatialGrowth(spec: SpatialGrowthSpec): SpatialGrowthGraph {
  const scale = spec.scale ?? 1;
  const groundY = spec.groundY ?? 0;
  const density = Math.max(0.5, Math.min(1.5, spec.density ?? 1));
  switch (spec.archetype) {
    case 'cantilever_scaffold':
      return buildCantileverScaffold(spec.seed, scale, groundY, density);
    case 'crystal_lattice':
      return buildCrystalLattice(spec.seed, scale, groundY, density);
    case 'branching_voxel':
      return buildBranchingVoxel(spec.seed, scale, groundY, density);
  }
}

/** Crisp architectural overshoot-and-settle curve (C2 smooth in, subtle 6% mechanical settle). */
function easeSnapSettle(u: number): number {
  const t = clamp01(u);
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  const s = smoothstep(0, 1, t);
  // Subtle damped snap overshoot peaking around t = 0.65 and settling cleanly to 1.0
  const bump = sin(t * TAU * 0.5) * (1 - t) * 0.14;
  return s + bump;
}

/**
 * Evaluate active 3D nodes and dynamically expanding bounding clusters at normalized `growth01`.
 * `beatPulse01` injects rhythmic load surges; `lockPulse01` drives the climax structural lock flash.
 */
export function evaluateSpatialGrowth(
  graph: SpatialGrowthGraph,
  growth01: number,
  beatPulse01 = 0,
  lockPulse01 = 0,
): EvaluatedSpatialGrowth {
  const g01 = clamp01(growth01);
  const beat = clamp01(beatPulse01);
  const lock = clamp01(lockPulse01);
  const growWindow = 0.075;

  const activeNodes: EvaluatedSpatialNode[] = [];
  const activeById = new Map<number, EvaluatedSpatialNode>();

  for (const node of graph.nodes) {
    if (g01 < node.birthAt) continue;
    const localU = clamp01((g01 - node.birthAt) / growWindow);
    const scale01 = easeSnapSettle(localU);
    if (scale01 <= 0.01) continue;
    const birthFlash = (1 - localU) * 0.55;
    const liveEmissive01 = clamp01(
      node.emissive01 * (0.72 + 0.55 * beat + 0.75 * lock) + birthFlash * 0.45,
    ) + lock * node.stress01 * 0.55;
    const liveStressKpa = Math.round(node.stressKpa * (0.94 + 0.18 * beat + 0.24 * lock));
    const ev: EvaluatedSpatialNode = { node, scale01, liveEmissive01, liveStressKpa };
    activeNodes.push(ev);
    activeById.set(node.id, ev);
  }

  const activeClusters: EvaluatedSpatialCluster[] = [];
  let totalActiveStressKpa = 0;
  for (const n of activeNodes) totalActiveStressKpa += n.liveStressKpa;

  for (const cluster of graph.clusters) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    let activeCount = 0;
    let stressSum = 0;
    let peakKpa = 0;
    for (const id of cluster.memberIds) {
      const ev = activeById.get(id);
      if (!ev) continue;
      activeCount++;
      stressSum += ev.node.stress01;
      if (ev.liveStressKpa > peakKpa) peakKpa = ev.liveStressKpa;
      const hx = ev.node.size[0] * 0.52 * ev.scale01;
      const hy = ev.node.size[1] * 0.52 * ev.scale01;
      const hz = ev.node.size[2] * 0.52 * ev.scale01;
      const [px, py, pz] = ev.node.position;
      if (px - hx < minX) minX = px - hx;
      if (py - hy < minY) minY = py - hy;
      if (pz - hz < minZ) minZ = pz - hz;
      if (px + hx > maxX) maxX = px + hx;
      if (py + hy > maxY) maxY = py + hy;
      if (pz + hz > maxZ) maxZ = pz + hz;
    }
    if (activeCount === 0) continue;
    const pad = 0.08;
    const meanStress01 = stressSum / activeCount;
    const reveal01 = activeCount / Math.max(1, cluster.memberIds.length);
    const stability01 = clamp01(1 - meanStress01 * 0.42 + lock * 0.28);
    activeClusters.push({
      id: cluster.id,
      tag: cluster.tag,
      generation: cluster.generation,
      min: [minX - pad, minY - pad, minZ - pad],
      max: [maxX + pad, maxY + pad, maxZ + pad],
      activeCount,
      totalCount: cluster.memberIds.length,
      meanStress01,
      peakStressKpa: peakKpa,
      stability01,
      reveal01,
    });
  }

  return {
    growth01: g01,
    activeNodes,
    activeClusters,
    totalActiveStressKpa,
    locked: lock >= 0.45,
  };
}
