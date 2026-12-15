#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
BIN_DIR="$SCRIPT_DIR/bin"
mkdir -p "$BIN_DIR"

echo "[sakugra-vk] Compiling sakugra_vk_march.cpp -> $BIN_DIR/sakugra_vk_march"
g++ -O3 -std=c++20 -Wall -Wextra "$SCRIPT_DIR/sakugra_vk_march.cpp" -o "$BIN_DIR/sakugra_vk_march" -lvulkan

compiled_count=0
for shader in "$SCRIPT_DIR/shaders/"*.comp; do
  [ -e "$shader" ] || continue
  base="$(basename "$shader" .comp)"
  echo "[sakugra-vk] Compiling $shader -> $BIN_DIR/${base}.spv"
  glslangValidator -V "$shader" -o "$BIN_DIR/${base}.spv"
  compiled_count=$((compiled_count + 1))
done

for required in postfx_extract_crt postfx_blur_sep postfx_composite_ascii; do
  if [ ! -f "$BIN_DIR/${required}.spv" ]; then
    echo "[sakugra-vk] ERROR: missing compiled post-FX shader $BIN_DIR/${required}.spv" >&2
    exit 1
  fi
done

echo "[sakugra-vk] Build complete (${compiled_count} shaders compiled)."
