#!/usr/bin/env bash
# Vendors the MediaPipe Tasks Vision runtime and the three landmark models into
# packages/mocap-bridge/vendor/mediapipe/. Run from anywhere inside the repo, after
# `source tools/env.sh` and `pnpm install`. Network use: only the three model URLs below.
#
#   bash packages/mocap-bridge/scripts/vendor-mediapipe.sh          copy runtime + fetch models
#   node packages/mocap-bridge/scripts/vendor-manifest.ts --check   re-hash against VENDOR.json
#
# Expected files afterwards (sizes and SHA-256 are pinned in vendor/mediapipe/VENDOR.json):
#   vision_bundle.mjs
#   wasm/vision_wasm_internal.js            wasm/vision_wasm_internal.wasm
#   wasm/vision_wasm_module_internal.js     wasm/vision_wasm_module_internal.wasm
#   models/pose_landmarker_full.task  models/hand_landmarker.task  models/face_landmarker.task
set -euo pipefail
PKG="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
SRC="$PKG/node_modules/@mediapipe/tasks-vision"
DST="$PKG/vendor/mediapipe"
BASE="https://storage.googleapis.com/mediapipe-models"
mkdir -p "$DST/wasm" "$DST/models"
[ -f "$SRC/vision_bundle.mjs" ] || { echo "missing $SRC (run pnpm install first)" >&2; exit 1; }
cp "$SRC/vision_bundle.mjs" "$DST/vision_bundle.mjs"
cp "$SRC"/wasm/* "$DST/wasm/"
fetch() { # <url path> <file name>
  if [ -s "$DST/models/$2" ]; then echo "have models/$2"; return 0; fi
  echo "fetching $BASE/$1"
  curl --fail --location --silent --show-error --proto '=https' --max-time 600 -o "$DST/models/$2.part" "$BASE/$1"
  mv "$DST/models/$2.part" "$DST/models/$2"
}
fetch pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task pose_landmarker_full.task
fetch hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task hand_landmarker.task
fetch face_landmarker/face_landmarker/float16/1/face_landmarker.task face_landmarker.task
ls -l "$DST" "$DST/wasm" "$DST/models"
