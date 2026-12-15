# Source this from bash (Git Bash on Windows or native bash/zsh on CachyOS/Debian Linux):
#   source tools/env.sh
# It keeps every tool write (pnpm, corepack, vitest, Godot, browser profiles, temp files, XDG)
# inside sakugra/.tools so nothing lands elsewhere on the machine.
CF_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]:-$0}")/.." && { pwd -W 2>/dev/null || pwd; })"
mkdir -p \
  "$CF_ROOT/.tools/localappdata" \
  "$CF_ROOT/.tools/appdata" \
  "$CF_ROOT/.tools/tmp" \
  "$CF_ROOT/.tools/xdg-cache" \
  "$CF_ROOT/.tools/xdg-config" \
  "$CF_ROOT/.tools/xdg-data" \
  "$CF_ROOT/.tools/home"

export CF_ROOT
export SAKUGRA_ROOT="$CF_ROOT"
export COREPACK_HOME="$CF_ROOT/.tools/corepack"
export COREPACK_ENABLE_DOWNLOAD_PROMPT=0
export LOCALAPPDATA="$CF_ROOT/.tools/localappdata"
export APPDATA="$CF_ROOT/.tools/appdata"
export TEMP="$CF_ROOT/.tools/tmp"
export TMP="$CF_ROOT/.tools/tmp"
export TMPDIR="$CF_ROOT/.tools/tmp"
export XDG_CACHE_HOME="$CF_ROOT/.tools/xdg-cache"
export XDG_CONFIG_HOME="$CF_ROOT/.tools/xdg-config"
export XDG_DATA_HOME="$CF_ROOT/.tools/xdg-data"
export npm_config_cache="$CF_ROOT/.tools/npm-cache"

case "$(uname -s 2>/dev/null || echo unknown)" in
  MINGW*|MSYS*|CYGWIN*|Windows_NT)
    # Bare `python` / `py` on Windows is the Microsoft Store WindowsApps install manager hazard.
    PATH="$(printf '%s' "$PATH" | tr ':' '\n' | grep -v -i '/Microsoft/WindowsApps$' | paste -sd ':' -)"
    export PATH
    python() { echo "blocked by tools/env.sh on Windows: use explicit venv python path" >&2; return 127; }
    python3() { python; }
    py() { python; }
    pip() { python; }
    pip3() { python; }
    ;;
esac

# pnpm 12 puts its store lock files under <home> unless HOME / USERPROFILE points into .tools.
pnpm() {
  if command -v corepack >/dev/null 2>&1; then
    USERPROFILE="$CF_ROOT/.tools/home" \
    HOME="$CF_ROOT/.tools/home" \
    XDG_DATA_HOME="$CF_ROOT/.tools/home/.local/share" \
    XDG_STATE_HOME="$CF_ROOT/.tools/home/.local/state" \
    XDG_CACHE_HOME="$CF_ROOT/.tools/xdg-cache" \
    corepack pnpm "$@"
  else
    USERPROFILE="$CF_ROOT/.tools/home" \
    HOME="$CF_ROOT/.tools/home" \
    XDG_DATA_HOME="$CF_ROOT/.tools/home/.local/share" \
    XDG_STATE_HOME="$CF_ROOT/.tools/home/.local/state" \
    XDG_CACHE_HOME="$CF_ROOT/.tools/xdg-cache" \
    command pnpm "$@"
  fi
}
