import { configDefaults, defineConfig } from 'vitest/config';

// Suites that assert wall-clock budgets (ms/frame, "< 30 s", hook/test timeouts) or drive a live browser/GPU.
// They pass alone but miss their budgets while sharing the CPU with the parallel forks, so they run after
// the parallel group, one file at a time.
const TIMING = [
  'packages/cloth-sim/test/stateless-cloth-challenge2.test.ts',
  'packages/contracts/test/poster-kit-and-t1.test.ts',
  'packages/pixel-renderer/test/cartridge-bridge-v2.test.ts',
  'packages/pixel-renderer/test/h2-fastpath-and-artdeco.test.ts',
  'packages/pixel-renderer/test/perf.test.ts',
  'packages/pixel-renderer/test/portrait.test.ts',
  'packages/rig-core/test/v14-voronoi-sdfforge.test.ts',
  'packages/studio-app/test/crown-of-ash-sdf.test.ts',
  'packages/studio-app/test/gpu-vaapi-and-worker-slots.test.ts',
  'packages/studio-app/test/live-look-mode1.test.ts',
  'packages/studio-app/test/mediapipe*.e2e.test.ts',
  'packages/studio-app/test/mode2-patch-and-portrait.test.ts',
  'packages/studio-app/test/music-video.test.ts',
  'packages/studio-app/test/reel-video2.test.ts',
  'packages/studio-app/test/s9-filmdoc-studio-ui.test.ts',
  'packages/studio-app/test/studio-rearchitect.e2e.test.ts',
  'packages/studio-app/test/w3-video*-reverse-zoom.test.ts',
];

export default defineConfig({
  test: {
    testTimeout: 120000,
    pool: 'forks',
    projects: [
      {
        extends: true,
        test: { name: 'parallel', include: ['packages/*/test/**/*.test.ts', 'tools/*/test/**/*.test.ts'], exclude: [...configDefaults.exclude, ...TIMING] },
      },
      { extends: true, test: { name: 'timing', include: TIMING, fileParallelism: false, sequence: { groupOrder: 1 } } },
    ],
  },
});
