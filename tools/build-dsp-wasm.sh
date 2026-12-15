#!/usr/bin/env bash
# Compile Sakugra's canonical Faust kernels to double-precision WebAssembly and pin their SHA-256.
#
#   tools/build-dsp-wasm.sh
#
# Output: packages/sfx-foley/src/music/engine/dsp/wasm/<kernel>.wasm + wasm-manifest.json
# (schema sakugra.dspwasm/1), consumed by dsp/wasmKernel.ts loadDspKernel(). Without `faust` the
# script exits 2 with an install hint and leaves the TypeScript parity kernels as the only backend.
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$ROOT/packages/sfx-foley/src/music/engine/faust"
OUT="$ROOT/packages/sfx-foley/src/music/engine/dsp/wasm"
KERNELS=(saturate4x ott3band ladderZdf)

if ! command -v faust >/dev/null 2>&1; then
  echo "build-dsp-wasm: 'faust' is not on PATH." >&2
  echo "build-dsp-wasm: install it with:  sudo pacman -S faust   (then re-run this script)" >&2
  echo "build-dsp-wasm: nothing written; the TypeScript parity kernels remain the active backend." >&2
  exit 2
fi
if ! command -v sha256sum >/dev/null 2>&1; then
  echo "build-dsp-wasm: 'sha256sum' (coreutils) is required." >&2
  exit 2
fi

FAUST_VERSION="$(faust --version 2>/dev/null | head -n 1 | awk '{print $NF}')"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

for k in "${KERNELS[@]}"; do
  if [[ ! -f "$SRC/$k.dsp" ]]; then
    echo "build-dsp-wasm: missing source $SRC/$k.dsp" >&2
    exit 1
  fi
  echo "build-dsp-wasm: faust -lang wasm-i -double $k.dsp"
  faust -lang wasm-i -double "$SRC/$k.dsp" -o "$TMP/$k.wasm"
done

mkdir -p "$OUT"
{
  printf '{\n  "schema": "sakugra.dspwasm/1",\n  "faust": "%s",\n  "kernels": [\n' "$FAUST_VERSION"
  sep=""
  for k in "${KERNELS[@]}"; do
    cp "$TMP/$k.wasm" "$OUT/$k.wasm"
    sha="$(sha256sum "$OUT/$k.wasm" | awk '{print $1}')"
    size="$(wc -c < "$OUT/$k.wasm" | tr -d ' ')"
    printf '%s    { "name": "%s", "file": "%s.wasm", "sha256": "%s", "bytes": %s }' "$sep" "$k" "$k" "$sha" "$size"
    sep=$',\n'
  done
  printf '\n  ]\n}\n'
} > "$TMP/wasm-manifest.json"
mv "$TMP/wasm-manifest.json" "$OUT/wasm-manifest.json"
echo "build-dsp-wasm: wrote ${#KERNELS[@]} kernels + wasm-manifest.json to $OUT"
