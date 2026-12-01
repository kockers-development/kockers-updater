#!/usr/bin/env sh
set -eu

TOOL_DIR="${HOME}/.gemini/tools/kockers-updater"
MARKER="# kockers-plugins-auto-update"

if command -v crontab >/dev/null 2>&1; then
  EXISTING="$(crontab -l 2>/dev/null || true)"
  FILTERED="$(printf '%s\n' "$EXISTING" | grep -v "$MARKER" || true)"
  printf '%s\n' "$FILTERED" | sed '/^$/d' | crontab -
fi

rm -rf "$TOOL_DIR"
echo "Автообновление Kockers Development отключено."
