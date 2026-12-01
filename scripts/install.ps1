$ErrorActionPreference = "Stop"

$Repo = "kockers-development/kockers-updater"
$ToolDir = Join-Path $HOME ".gemini\tools\kockers-updater"
$TaskName = "KockersPluginsAutoUpdate"

function Require-Command($name, $label) {
  if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
    throw "$label не найден в PATH. Установи $label и повтори запуск."
  }
}

Require-Command "node" "Node.js 20+"
Require-Command "git" "Git"

$major = [int]((node -v).TrimStart('v').Split('.')[0])
if ($major -lt 20) {
  throw "Требуется Node.js 20 или новее (найдена $(node -v))."
}

New-Item -ItemType Directory -Force -Path (Split-Path $ToolDir) | Out-Null

if (Test-Path (Join-Path $ToolDir ".git")) {
  Write-Host "Обновляю kockers-updater..."
  git -C $ToolDir pull --ff-only
} else {
  if (Test-Path $ToolDir) { Remove-Item $ToolDir -Recurse -Force }
  Write-Host "Устанавливаю kockers-updater из GitHub..."
  git clone --depth 1 "https://github.com/$Repo.git" $ToolDir
}

$UpdaterScript = Join-Path $ToolDir "dist\updater.mjs"
$NodeExe = (Get-Command node).Source
$WrapperCmd = "powershell.exe"
$WrapperArgs = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -Command `"& '$NodeExe' '$UpdaterScript' --quiet`""

try {
  $action = New-ScheduledTaskAction -Execute $WrapperCmd -Argument $WrapperArgs
  $triggers = @(
    New-ScheduledTaskTrigger -AtLogOn
    New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 4)
  )
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings -Description "Автообновление плагинов, хуков и MCP App организации Kockers Development по релизам GitHub" -Force | Out-Null
  Write-Host "Задача автообновления зарегистрирована: $TaskName (при входе в Windows и каждые 4 часа)."
} catch {
  Write-Warning "Не удалось создать задачу через Register-ScheduledTask ($($_.Exception.Message)). Пробую schtasks..."
  schtasks /Create /TN $TaskName /TR "`"$NodeExe`" `"$UpdaterScript`" --quiet" /SC HOURLY /MO 4 /F | Out-Null
  Write-Host "Задача автообновления зарегистрирована через schtasks: $TaskName (каждые 4 часа)."
}

Write-Host "Запускаю синхронизацию всех плагинов kockers-development..."
& $NodeExe $UpdaterScript
Write-Host "Готово. Перезапусти Antigravity, чтобы подхватить обновлённые плагины и MCP-серверы."
