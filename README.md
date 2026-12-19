# Sakugra

**[Website (`sakugra.com`)](https://sakugra.com)** · **[Support on Patreon](https://www.patreon.com/Sakugra)** · **[YouTube (`@Sakugra`)](https://www.youtube.com/@Sakugra)** · **[X (`@sakugra_`)](https://x.com/sakugra_)** · **[Instagram (`@sakugra`)](https://www.instagram.com/sakugra/)** · **[TikTok (`@lev3rward`)](https://www.tiktok.com/@lev3rward)** · **[Latest Release (`v4.0.0`)](https://github.com/sakugra/sakugra/releases/latest)**

**A real creative studio built for AI agents. Zero AI-generated pixels.**

Sakugra is a free, open-source (**GNU GPLv3**) deterministic creative studio that your AI agent directly interfaces with over MCP: original 3D and 2D scenes (`sakugra_scene`), sandboxed 60fps code animation (`sakugra_eval`), live Blender 5.3 co-work (`sakugra_blender`), chainable GPU VFX shaders (`sakugra_vfx`), 18-bone rigs with Verlet cloth and webcam mocap (`sakugra_rig`), deterministic phase-accumulator DSP audio (`sakugra_audio`), isolated per-thread live preview (`sakugra_viewer`), and animated MP4 + SHA-256 C2PA exports (`sakugra_export`).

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
2. In Blender 5.3, verify the **Sakugra Live Co-Work** add-on is enabled (or install `sakugra-blender-bridge.zip` from [GitHub Releases](https://github.com/sakugra/sakugra/releases/latest)).
3. In the 3D Viewport, press **N**, open the **Sakugra** panel, and toggle live sync to stream poses, cameras, and beat markers beside Atelier.

## Sound and Picture

Pair CC0 symphony samples and deterministic phase-accumulator synths with foley recorded for individual gestures. For Gate 9 acoustic QA, inspect `acoustic_sight_plate.png` against the picture (at least 8 LU loudness range, true peak no higher than -1 dBTP, mono sub, wide air).

Read [ARTIST_OUTPUT_NOTE.md](ARTIST_OUTPUT_NOTE.md), [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md), and [CONTRIBUTING.md](CONTRIBUTING.md).

## Support & Community

Every tool, engine, shader, and feature in Sakugra stays free and open source under **GNU GPLv3** with zero locked tiers and 100% output ownership.

- **Patreon (Optional Support):** [patreon.com/Sakugra](https://www.patreon.com/Sakugra) (fund ongoing engine development, behind-the-scenes breakdowns, and open CC0 vault packs).
- **Website & Interactive Sandbox:** [sakugra.com](https://sakugra.com)
- **YouTube Showcases & Breakdowns:** [youtube.com/@Sakugra](https://www.youtube.com/@Sakugra)
- **X (Updates & Drops):** [x.com/sakugra_](https://x.com/sakugra_)
- **Instagram (Reels & Stills):** [instagram.com/sakugra](https://www.instagram.com/sakugra/)
- **TikTok:** [tiktok.com/@lev3rward](https://www.tiktok.com/@lev3rward)
- **Support & Feedback:** `sakugrahelp@gmail.com`
