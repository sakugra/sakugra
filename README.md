# Sakugra Atelier

Sakugra Atelier is a local, open-source, deterministic Zero-AI creative engine built for real-time in-chat MCP co-direction, LLM-native 3D/2D scene authoring (`sakugra_scene`, `sakugra_eval`, `sakugra_inspect`, `sakugra_render`, `sakugra_audio`), and Blender 5.3 Live Co-Work. One GNU GPLv3 codebase ships all 33 Style Cartridges (full CPU + WebGL2 parity), 7 Sonic Cartridges, deterministic GPU/CPU VFX passes, SHA-256 Zero-AI provenance receipts, and C2PA Content Credentials.

## Option 1: One-Line MCP Server (Zero Clone)

Requires **Node.js 24 or newer**. Add Sakugra to any MCP-compatible host:

```json
{
  "mcpServers": {
    "sakugra": {
      "command": "npx",
      "args": ["--allow-git=all", "-y", "github:sakugra/sakugra"]
    }
  }
}
```

Or with pnpm (`pnpm dlx` directly from the GitHub Release tarball):

```bash
pnpm dlx https://github.com/sakugra/sakugra/releases/latest/download/sakugra-mcp.tgz
```

Every chat thread automatically spawns an isolated real-time preview instance (`ui://sakugra/atelier.html`) so multiple conversations never collide and you can watch every tool call, Take A/B render, AOV pass peel, and audio sight plate live inside chat.

## Option 2: Full Source + Blender 5.3 Live Co-Work

Install **Node.js 24+**, **pnpm 12+**, and optionally **Blender 5.3** and **FFmpeg**:

```sh
git clone https://github.com/sakugra/sakugra.git
cd sakugra
pnpm install --frozen-lockfile
pnpm typecheck
pnpm test
```

Start the local loopback web studio or install the Blender 5.3 add-on:

```sh
node packages/studio-app/src/cli.ts serve
node packages/studio-app/src/cli.ts install-blender-addon
```

1. Open the local studio URL printed in the terminal (`http://127.0.0.1:5185/`).
2. In Blender 5.3, verify the **Sakugra Live Co-Work** add-on is enabled (or install `sakugra-blender-bridge.zip` from GitHub Releases).
3. In the 3D Viewport, press **N**, open the **Sakugra** panel, and toggle live sync to stream poses, cameras, and beat markers beside Atelier.

## Sound and Picture

Pair CC0 symphony samples with foley recorded for individual gestures. For Gate 9 acoustic QA, inspect `acoustic_sight_plate.png` against the picture (at least 8 LU loudness range, true peak no higher than -1 dBTP, mono sub, wide air).

Read [ARTIST_OUTPUT_NOTE.md](ARTIST_OUTPUT_NOTE.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and [CONTRIBUTING.md](CONTRIBUTING.md).

## Support on Patreon

[Support Sakugra on Patreon](https://www.patreon.com/Sakugra) to help fund development. Every cartridge and feature is free and open under GPLv3 without a membership.
