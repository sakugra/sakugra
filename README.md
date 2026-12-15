# Sakugra Atelier

Sakugra Atelier is a local, open-source studio for real-time work alongside Blender 5.3. One GNU GPLv3 codebase includes all 33 Zero-AI Style Cartridges. Keep your rig and keyframes in Blender and compare engraving, linocut and two-ink risograph treatments in Atelier.

## Quickstart

Install Blender 5.3, Node.js 24 or newer and pnpm 12.26.0. Download and extract the source from [Sakugra on GitHub](https://github.com/sakugra). From the folder containing `pnpm-workspace.yaml`, run the following commands.

```sh
pnpm install --frozen-lockfile
node packages/studio-app/src/cli.ts serve
```

1. Open the local studio address printed in the terminal. Leave the server running.
2. In Blender, choose **Edit > Preferences > Add-ons > Install from Disk**. Select `tools/blender-sakugra-bridge/sakugra_blender_bridge.py` and enable the Sakugra bridge.
3. Open a scene. In the 3D Viewport, press **N**, open **Sakugra** and choose a writable export folder. For live previews, enter the local studio URL and session token.
4. Click **Export & Push to Sakugra**. Check the exported `.glb` and companion `.scene.json`. Change a pose and push again to review the new pose beside the original scene.

## Sound and picture

Pair CC0 symphony samples with foley recorded for individual gestures. For Gate 9 acoustic QA, listen through the cut and inspect `acoustic_sight_plate.png` against the picture. Check that impacts land on the intended frames, quiet passages stay clear and reverb tails finish cleanly. Verify at least 8 LU of loudness range and a true peak no higher than -1 dBTP.

Read the [artist output note](ARTIST_OUTPUT_NOTE.md), [third-party notices](THIRD_PARTY_NOTICES.md) and [contributor guide](CONTRIBUTING.md).

## Support on Patreon

[Support Sakugra on Patreon](https://www.patreon.com/Sakugra) to help fund development. Every cartridge is available without a membership.
