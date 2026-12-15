# vault/audio/foley

48 kHz / 24-bit real or verified CC0-1.0 recordings: `<material>/<action>/` (steel, wood, stone, glass, cloth, paper, footsteps), 4-6 round-robin variants x p/mf/ff.

Holds 4 real human recordings (`origin: 'human_recording'`): 167 ms peak-transient excerpts, mono 48 kHz / 24-bit, 24,044 B each, trimmed from the Sakugra IRL demo stage-2 takes:

| File | Provides |
| --- | --- |
| `pen_scratch_mono_48k24.wav` | `foley:pen_scratch`, `foley:pen_on_paper` |
| `brush_swatter_mono_48k24.wav` | `foley:brush_swatter`, `foley:swish` |
| `paper_crumple_mono_48k24.wav` | `foley:paper_crumple`, `foley:paper` |
| `landing_thump_mono_48k24.wav` | `foley:landing_thump`, `impact_layer:body` |

Still missing: round robins, dynamics layers, and the steel / wood / stone / glass / footstep materials. Ingest per `docs/SAKUGRA_SOUND_AND_ASSET_LAW.md` Rule Set II (II.4 promotion gate): add the file here, add its `VaultAsset` entry to `packages/asset-vault/src/vault.ts`, run `node packages/asset-vault/src/cli.ts`, keep each file <= 32 KB.
