# Sakugra Canonical Faust `.dsp` Reference Kernels (Wave M1)

This directory stores canonical Faust `.dsp` specifications mirroring the deterministic Float64 TypeScript parity kernels in `../dsp/` and `../fx/`:

| Faust `.dsp` | Float64 Parity Kernel | Role |
| :--- | :--- | :--- |
| `saturate4x.dsp` | `../fx/saturate.ts` | Six-mode distortion core (`soft_adaa2`, `hard_clip`, `asym_diode`, `wavefold`, `sine_fold`, `rectify`) with matched parallel dry; runs inside the host 4x/8x Kaiser polyphase oversampler (`../dsp/oversample.ts`). |
| `ott3band.dsp` | `../fx/ott.ts` (+ `../fx/multibandOtt.ts`) | 3-band LR4 (`88 Hz` / `2.5 kHz`) upward/downward OTT with all-pass-aligned dry path and `-55 dB` upward gate. |
| `ladderZdf.dsp` | `../dsp/ladderZdf.ts` | Zero-Delay Feedback 4-pole nonlinear transistor ladder filter (LP24 / LP12 / BP12 / HP24) shared by `dsp/` and flagship instruments (`supersawV2.ts`, `wavetable.ts`). |
| `wavefolder_adaa.dsp` | `../dsp/wavefolder.ts` | First-order ADAA West-Coast sine wavefolder with analytical antiderivative. |
| `hyper_dimension.dsp` | `../fx/hyperDimension.ts` | 4-voice quadrature Hyper chorus + 4-tap Dimension micro-diffuser with mono-safe Side HPF (`>= 160 Hz`). |

`ladder_zdf.dsp` and `multiband_ott.dsp` are superseded by `ladderZdf.dsp` and `ott3band.dsp` and are slated for deletion.

## WASM build

`tools/build-dsp-wasm.sh` compiles `saturate4x.dsp`, `ott3band.dsp`, and `ladderZdf.dsp` with `faust -lang wasm-i -double` into `../dsp/wasm/*.wasm` and writes `../dsp/wasm/wasm-manifest.json` (`sakugra.dspwasm/1`, SHA-256 per kernel). Without `faust` on `PATH` it exits with an install hint (`sudo pacman -S faust`) and writes nothing.

`../dsp/wasmKernel.ts` (`loadDspKernel(name, tsFallback, wasmBytes?, opts)`) only runs `.wasm` bytes whose SHA-256 matches the manifest, wiring Faust's `env` math imports to `detMath`; with no bytes supplied it runs the TypeScript parity kernel. All default L0–L3 renders use the pure `detMath` Float64 TypeScript kernels with zero external binary dependencies, so Node, Chromium, and Worker builds stay 100% bit-identical (`Gate 2` & `Gate 9`).
