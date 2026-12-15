#!/usr/bin/env bash
set -euo pipefail
here=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
# Invoke with agy-run -- blender-hip.sh ... so the wrapper keeps its own PATH.
export PYTHONHOME=/usr PATH=/usr/bin:/bin
unset PYTHONPATH
# Load the input file before configuring Cycles, but before any render action.
args=()
while (($#)); do
  case "$1" in
    --factory-startup|*.blend) args+=("$1"); shift ;;
    *) break ;;
  esac
done
exec blender -b "${args[@]}" --python-exit-code 1 -P "$here/blender_pass_rig.py" "$@"
