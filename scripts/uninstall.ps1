$ErrorActionPreference = "Stop"

$ToolDir = Join-Path $HOME ".gemini\tools\kockers-updater"
$TaskName = "KockersPluginsAutoUpdate"

try {
  Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
} catch {
  schtasks /Delete /TN $TaskName /F 2>$null | Out-Null
}

if (Test-Path $ToolDir) {
  Remove-Item $ToolDir -Recurse -Force
}

Write-Host "Автообновление Kockers Development отключено ($TaskName удалена, $ToolDir очищена)."
