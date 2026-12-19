# Third-Party Notices

Sakugra Atelier is licensed under the GNU General Public License v3.0 or later (`LICENSE`).
This file records third-party software packages and optional external tools referenced or bundled in Sakugra releases.

## Direct Runtime & Build Dependencies (npm)

| Component | Version / Range | License | Upstream | Role in Sakugra |
| --- | --- | --- | --- | --- |
| `@modelcontextprotocol/sdk` | `^1.29.0` | MIT | https://github.com/modelcontextprotocol/typescript-sdk | MCP protocol helpers and client/server transport |
| `@modelcontextprotocol/ext-apps` | `^1.5.0` | MIT | https://github.com/modelcontextprotocol/ext-apps | Attached per-thread MCP App iframe client (`liveClient.iife.js`) |
| `three` | `^0.175.0` | MIT | https://github.com/mrdoob/three.js | Optional browser interactive 3D viewport and FX stage |
| `@mediapipe/tasks-vision` | `^0.10.34` | Apache-2.0 | https://github.com/google-ai-edge/mediapipe | Optional client-side landmark extraction for human mocap |
| `esbuild` | `^0.25.0` | MIT | https://github.com/evanw/esbuild | Build-time bundler for standalone MCP and Live Viewer IIFE |
| `typescript` | `^5.8.0` | Apache-2.0 | https://github.com/microsoft/TypeScript | Development type-checking |
| `vitest` | `^5.1.2` | MIT | https://github.com/vitest-dev/vitest | Automated test suite runner |

## Optional External Host Tools (Not Bundled)

Sakugra invokes these tools only when installed separately by the user on the host machine.

| Tool / Pack | License | Upstream | Role |
| --- | --- | --- | --- |
| Node.js (`>= 22.18` / `24+`) | MIT | https://nodejs.org/ | Core JavaScript/TypeScript runtime |
| FFmpeg / ffprobe | LGPLv2.1+ / GPLv2+ | https://ffmpeg.org/ | Deterministic MP4 muxing, AAC encoding, and Gate 9 loudness inspection |
| Blender 5.3 + Python API (`bpy`) | GNU GPLv3 or later | https://www.blender.org/ | Optional Live Co-Work 3D scene authoring and multi-shard Cycles/EEVEE Next AOV rendering |
| FluidSynth + FluidR3 GM SoundFont | LGPLv2.1 / MIT | https://www.fluidsynth.org/ | Optional acoustic MIDI-to-WAV rendering |
| sfizz | BSD-2-Clause | https://github.com/sfztools/sfizz | Optional SFZ instrument rendering |
| Godot Engine 4.x | MIT | https://godotengine.org/ | Optional 3D cinema runner and exported `.tres` sprite sheet target |

## Optional CC0-1.0 Media & External Asset Packs (Not Bundled in Public Git)

When users install optional external CC0 asset packs (`vault/packs/` or `~/.local/share/sakugra/packs/`):

| Source | License | Upstream | Attribution Notes |
| --- | --- | --- | --- |
| Poly Haven HDRIs & PBR Maps | CC0-1.0 | https://polyhaven.com/ | Public domain; original asset titles and SHA-256 digests recorded in pack manifests |
| Versilian Studios Chamber Orchestra 2 (VSCO 2 CE) | CC0-1.0 | https://vis.versilstudios.com/vsco-2.html | Public domain orchestral SFZ/WAV samples |
| MakeHuman / MPFB2 | CC0-1.0 (exported base meshes) / AGPL-3.0 (add-on) | https://static.makehumancommunity.org/mpfb.html | Separate add-on license from exported mesh outputs |
| Dragonfly Reverb (optional studio DAW plugin) | GNU GPLv3 | https://michaelwillis.github.io/dragonfly-reverb/ | External optional audio plugin |

All deterministic pixel shaders, DSP synthesis engines, procedural vault recipes (`vault/`), and visual/audio QA gates shipped in Sakugra Atelier contain `0` AI-generated pixels and `0` AI-generated audio samples.
