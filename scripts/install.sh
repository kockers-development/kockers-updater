#!/usr/bin/env sh
set -eu

REPO="kockers-development/kockers-updater"
TOOL_DIR="${HOME}/.gemini/tools/kockers-updater"
MARKER="# kockers-plugins-auto-update"

if ! command -v node >/dev/null 2>&1; then
  echo "Node.js 20+ не найден в PATH. Установи Node.js и повтори запуск." >&2
  exit 1
fi
if ! command -v git >/dev/null 2>&1; then
  echo "Git не найден в PATH. Установи Git и повтори запуск." >&2
  exit 1
fi

NODE_MAJOR="$(node -p "process.versions.node.split('.')[0]")"
if [ "$NODE_MAJOR" -lt 20 ]; then
  echo "Требуется Node.js 20 или новее (найдена $(node -v))." >&2
  exit 1
fi

mkdir -p "$(dirname "$TOOL_DIR")"

if [ -d "$TOOL_DIR/.git" ]; then
  echo "Обновляю kockers-updater..."
  git -C "$TOOL_DIR" pull --ff-only
else
  rm -rf "$TOOL_DIR"
  echo "Устанавливаю kockers-updater из GitHub..."
  git clone --depth 1 "https://github.com/${REPO}.git" "$TOOL_DIR"
fi

NODE_BIN="$(command -v node)"
CRON_LINE="0 */4 * * * ${NODE_BIN} \"${TOOL_DIR}/dist/updater.mjs\" --quiet ${MARKER}"

if command -v crontab >/dev/null 2>&1; then
  EXISTING="$(crontab -l 2>/dev/null || true)"
  FILTERED="$(printf '%s\n' "$EXISTING" | grep -v "$MARKER" || true)"
  printf '%s\n%s\n' "$FILTERED" "$CRON_LINE" | sed '/^$/d' | crontab -
  echo "Cron-задача автообновления настроена (каждые 4 часа)."
fi

echo "Запускаю синхронизацию всех плагинов kockers-development..."
"$NODE_BIN" "${TOOL_DIR}/dist/updater.mjs"
echo "Готово. Перезапусти Antigravity, чтобы подхватить обновлённые плагины и MCP-серверы."
