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
$VbsLauncher = Join-Path $ToolDir "run-hidden.vbs"

# VBScript launcher runs node completely hidden without flashing a console window
$vbsBody = @"
Set sh = CreateObject("WScript.Shell")
sh.Run """$NodeExe"" ""$UpdaterScript"" --quiet", 0, False
"@
Set-Content -Path $VbsLauncher -Value $vbsBody -Encoding ASCII

$registered = $false
try {
  $action = New-ScheduledTaskAction -Execute "wscript.exe" -Argument "//B `"$VbsLauncher`""
  $triggers = @(
    New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME
    New-ScheduledTaskTrigger -Once -At (Get-Date).AddMinutes(5) -RepetitionInterval (New-TimeSpan -Hours 4)
  )
  $settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $triggers -Settings $settings -Description "Автообновление плагинов, хуков и MCP App организации Kockers Development по релизам GitHub" -Force -ErrorAction Stop | Out-Null
  $registered = $true
  Write-Host "Задача автообновления зарегистрирована: $TaskName (при входе в Windows и каждые 4 часа)."
} catch {
  # Fallback for non-admin sessions via schtasks (no spaces in wscript path)
  $trCmd = "wscript.exe //B `"$VbsLauncher`""
  $p = Start-Process -FilePath "schtasks.exe" -ArgumentList @("/Create", "/TN", $TaskName, "/TR", $trCmd, "/SC", "HOURLY", "/MO", "4", "/F") -NoNewWindow -Wait -PassThru
  if ($p.ExitCode -eq 0) {
    $registered = $true
    Write-Host "Задача автообновления зарегистрирована: $TaskName (каждые 4 часа)."
  } else {
    Write-Warning "Не удалось зарегистрировать задачу в Планировщике заданий (код $($p.ExitCode)). Запускай обновление вручную: node `"$UpdaterScript`""
  }
}

Write-Host "Запускаю синхронизацию всех плагинов kockers-development..."
& $NodeExe $UpdaterScript
Write-Host "Готово. Перезапусти Antigravity, чтобы подхватить обновлённые плагины и MCP-серверы."
