<div align="center">
  <img src="assets/logo.svg" width="84" height="84" alt="Kockers Updater" />
  <h1>Kockers Updater</h1>
  <p>CLI-утилита автообновления всех плагинов, хуков и MCP App организации <strong>Kockers Development</strong> по релизам GitHub — для Windows, macOS и Linux.</p>

  <p>
    <a href="https://github.com/kockers-development/kockers-updater/releases"><img src="https://img.shields.io/github/v/release/kockers-development/kockers-updater?style=flat-square&color=3d8bff" alt="Release" /></a>
    <img src="https://img.shields.io/badge/Node.js-20%2B-5fc98a?style=flat-square" alt="Node.js 20+" />
    <img src="https://img.shields.io/badge/license-MIT-a8a8af?style=flat-square" alt="MIT License" />
  </p>
</div>

---

Работает без внешних npm-зависимостей, не тратит токены агента и сама подхватывает новые плагины организации по тегам `plugin`, `hook` и `mcp`.

## Что умеет

- **Автообнаружение плагинов организации** — запрашивает публичные репозитории `kockers-development` с тегами `plugin` / `hook` / `mcp` (`kockers-craft`, `codebase-memory-guard`, `material-guard`, `context-guard`, `ru-text-guard` и все будущие плагины).
- **Обновление строго по релизам (`releases/latest`)** — скачивает и переключает плагин только при выходе нового тега релиза (например, `v1.0.0` → `v1.1.0`), а при отсутствии релизов отслеживает последний коммит ветки `main`.
- **Кросс-агентная синхронизация** — устанавливает плагины в `~/.gemini/config/plugins/<name>`, автоматически зеркалирует их скиллы в `~/.agents/skills/` и утилиты `ru-text-guard` в `~/.agents/tools/ru-text/`.
- **Фоновый запуск по расписанию** — на Windows создаёт задачу `KockersPluginsAutoUpdate` в Планировщике заданий (при входе в систему и каждые 4 часа, в скрытом окне), на macOS и Linux добавляет cron-задачу раз в 4 часа.
- **Устойчивость к сбоям сети** — встроенные повторы запросов к GitHub API и `git` + компактный лог в `~/.gemini/logs/kockers-updater.log`.

## Требования

- **Node.js 20+**
- **Git**

## Установка и включение автообновления

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/kockers-development/kockers-updater/main/scripts/install.ps1 | iex
```

### macOS и Linux

```sh
curl -fsSL https://raw.githubusercontent.com/kockers-development/kockers-updater/main/scripts/install.sh | sh
```

После запуска установщик поставит `kockers-updater` в `~/.gemini/tools/kockers-updater`, настроит расписание и сразу скачает все актуальные плагины организации. Перезапусти Antigravity, чтобы применить обновления MCP-серверов и хуков.

## Ручной запуск и флаги

```sh
# Обычная проверка и обновление новых релизов
node ~/.gemini/tools/kockers-updater/dist/updater.mjs

# Принудительная переустановка всех плагинов
node ~/.gemini/tools/kockers-updater/dist/updater.mjs --force

# Пробный запуск без изменений на диске
node ~/.gemini/tools/kockers-updater/dist/updater.mjs --dry-run

# Обновить только выбранные плагины
node ~/.gemini/tools/kockers-updater/dist/updater.mjs --plugins kockers-craft,material-guard
```

## Настройка списка плагинов

По умолчанию обновляются все плагины `kockers-development`. Чтобы зафиксировать свой список, создай `~/.gemini/config/kockers-updater.json`:

```json
{
  "org": "kockers-development",
  "plugins": ["kockers-craft", "codebase-memory-guard", "material-guard", "context-guard", "ru-text-guard"]
}
```

## Отключение автообновления

### Windows (PowerShell)

```powershell
irm https://raw.githubusercontent.com/kockers-development/kockers-updater/main/scripts/uninstall.ps1 | iex
```

### macOS и Linux

```sh
curl -fsSL https://raw.githubusercontent.com/kockers-development/kockers-updater/main/scripts/uninstall.sh | sh
```

## Безопасность

Подробности — в [SECURITY.md](./SECURITY.md).

## Разработка и проверка

```bash
npm run build
npm test
```

## Лицензия

[MIT](LICENSE)
