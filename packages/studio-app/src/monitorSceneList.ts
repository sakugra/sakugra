/** Starter scenes of the Scene & AI Monitor (metadata only: the page imports this, the render Worker the renderers). */
export interface MonitorSceneInfo {
  readonly id: string;
  readonly label: string;
  readonly code: string;
  /** Cartridge the scene opens with (`native` = its own look). */
  readonly cartridge: string;
  /** Frame count; `0` = known once the Worker has baked the scene (the shinobi: slash keys x 8 directions). */
  readonly frames: number;
  readonly fps: number;
  readonly w: number;
  readonly h: number;
  /** Whether the Yaw slider turns the subject. */
  readonly yaw: boolean;
  readonly kernel: string;
  readonly blurb: string;
}

export const MONITOR_SCENES: readonly MonitorSceneInfo[] = [
  { id: 'f28_portal', label: 'Sunlit Dreamscape Portal', code: 'F28', cartridge: 'dreamscape_sunlit_portal', frames: 48, fps: 24, w: 400, h: 300, yaw: true, kernel: 'asset-vault/p5 rasterizeDreamscapeGbuffer + T3 shadow mask', blurb: 'Terracotta courtyard, keyhole arch, crisp cast umbra; slow camera orbit.' },
  { id: 'f31_totem', label: 'Vector-Surrealism Totem', code: 'F31', cartridge: 'vector_surrealism_totem', frames: 48, fps: 24, w: 480, h: 270, yaw: false, kernel: 'asset-vault/p5 renderPenroseTotemGbuffer (phase)', blurb: 'Impossible Penrose loop, watcher eyes and flaming chalice cycling one phase.' },
  { id: 'founder_bust', label: 'Spark-Contour Atelier Sculpt', code: 'F32', cartridge: 'spark_contour_mythic', frames: 48, fps: 30, w: 480, h: 270, yaw: true, kernel: 'asset-vault/p5 rasterizeFounderBustGbuffer + T5 contour spark reveal', blurb: 'Comet sparks race along the wavy hair and cheekbone ridges until the bust is revealed.' },
  { id: 'shinobi_katana', label: 'Shadow Shinobi 8-Dir Katana', code: 'P2', cartridge: 'native', frames: 0, fps: 12, w: 320, h: 240, yaw: true, kernel: 'asset-vault/p2 shadow_shinobi + pixel-renderer/renderCellWith', blurb: 'Iaijutsu unsheathe slash in all 8 sprite directions, Verlet scarf.' },
  { id: 'breakcore_cut', label: 'Breakcore Stage Cut', code: 'STG', cartridge: 'native', frames: 192, fps: 30, w: 320, h: 180, yaw: false, kernel: 'stage/fxCompositor StageFrameRenderer (causal 12-frame rack)', blurb: '196 BPM Amen cut: camera cuts, shatter vessel and the Breakcore FX rack.' },
];
