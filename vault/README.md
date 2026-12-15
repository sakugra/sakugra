# Sakugra Premade Asset Vault

The law is in `docs/SAKUGRA_SOUND_AND_ASSET_LAW.md` (Rule Set II). The code is `@sakugra/asset-vault` (`packages/asset-vault`).

- `index.json` is generated. Never hand-edit it. Each entry has its SHA-256, size, SPDX license and `zero_ai_attestation`.
- Recipe `.json` files point at the `@sakugra/asset-vault` exports that build the asset. They also pin that module's source by `module_sha256`, so editing a promoted module fails `verifyVaultIntegrity` until it passes QA again and the vault is regenerated.
- Regenerate and verify: `agy-run -- node packages/asset-vault/src/cli.ts`.
- Pull assets with `queryVaultAssets({ provides: 'weapon:katana' })`. Plan a project with `buildAssetPullSheet([...])` (it needs at least 80% vault hits, 0 gaps and 0 impersonations).

```text
vault/
├── index.json
├── audio/{foley,sweeps,impacts,ambience,ir}/
├── music/{patches,wavetables,kits,stems}/
└── visual/{rigs,props,architecture,environments,vfx}/
```

## Vault contents (`60` verified Zero-AI assets, updated 2026-12-12)

| Domain | Vaulted | Still a gap |
| :--- | :--- | :--- |
| visual | ShadowShinobi rig, 9 state clips, scarf/obi cloth, katana/scabbard/kunai (P2); keystone arch + columns, keystone shatter, 5 Godot `.gdshader` files carrying the 7 cartridge kernel ports (P3); mirror bust, mirror arch pedestal, Voronoi glass fracture (P1); armillary, stepped plinth, crystal obelisk shards, calligraphy seal, sanctuary island (P4); founder atelier bust, peony stem, Penrose totem, dreamscape courtyard (P5); winged Victory statue, master strokes, intent conductor, deterministic webkit, **mechanical primitives kit** (`visual.props.mechanical_primitives`), **cordless drill cutaway** (`visual.props.cordless_drill_cutaway`), **Mechanism-as-Beat kit** (`visual.vfx.mechanism_beat_kit`: Pitch-to-Beat clock + deterministic cutaway particles), **Retro Engineering HUD kit** (`visual.vfx.engineering_hud_kit`: boxed title card, transport pill, analog tach, live step sequencer), and **bicycle freehub cutaway** (`visual.props.bicycle_freehub_cutaway`: 36-tooth ratchet ring, 3 pawls, 5-cog cassette, bearings, peelable shell) (P6) | quadruped and cape templates, swept blade smears, shockwave rings, dust puffs |
| music | felt piano, glass bell, heartbeat, glass pad, warm bass, unison pulse, supersaw v2, wavetable synth, 5 flagship wavetable banks, and 3 `S-rave` patches (`rave_supersaw`, `rave_wt_lead`, `rave_arp_pluck`) | additional acoustic multisamples and orchestral kits |
| audio | mono sub-drop impact layer (`audio.impacts.sub_drop_85_30`), decorrelated stereo stone-chamber IR (`audio.ir.small_stone_chamber`, deterministic DSP); 4 first-party dry foley recordings (`pen_scratch`, `brush_swatter`, `paper_crumple`, `landing_thump`); 4 deterministic mechanical DSP foley stems (`dc_motor_whine`, `clutch_ratchet_click`, `chuck_jaw_ratchet`, `freehub_pawl_snap`, 48 kHz / 16-bit mono, `<= 32 KB`) + continuous Pitch-to-Beat impulse train | remaining Atelier Sessions one-shots and verified CC0-1.0 multisamples: sweeps, ambience, 4-channel true-stereo IRs |

Four first-party dry human foley recordings (`pen_scratch`, `brush_swatter`, `paper_crumple`, `landing_thump`) are seeded in `vault/audio/foley/`. Fill the remaining Atelier Sessions one-shot and verified CC0-1.0 multisample gaps above using real human or verified CC0-1.0 recordings, which are fully legal under the Zero-AI Law.
