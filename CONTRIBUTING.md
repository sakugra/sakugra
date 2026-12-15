# Contributing to Sakugra Atelier

Start with the [quickstart](README.md#quickstart). Create a branch for one change. For a bug, record the smallest scene or input that reproduces it and describe what you expected to see.

## TypeScript

Keep browser and worker code free of Node.js imports. In rendering code, use the shared deterministic math helpers and explicit seeds. Add a regression test beside the existing tests for the affected package. Render the same input twice and compare the results before updating any reference images.

Run `pnpm typecheck` and `pnpm test` from the repository root. For a bridge change, also run `pnpm exec vitest run packages/studio-app/test/blender-livelink-e2e.test.ts`.

## Blender 5.3 Python add-on

Edit `tools/blender-sakugra-bridge/sakugra_blender_bridge.py`. Pair each registered class and property with cleanup in `unregister()`. Disable and enable the add-on twice and check that the sidebar contains one Sakugra panel.

Export a small rig with a camera and light to a fresh folder. Check the mesh scale, bone names and camera framing against Blender. Repeat with the studio running and verify the preview updates after a pose change. Then stop the server and check that a local export still works.

## Pull requests

Include the Blender and Node.js versions, test results and before-and-after images for visual changes. Remove session tokens and machine-specific paths from logs. Identify the source and license of any new assets in the [notices](THIRD_PARTY_NOTICES.md). Submit code you can share under GNU GPLv3.
