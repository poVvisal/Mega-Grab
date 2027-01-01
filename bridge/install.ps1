# Mega Grab Local Bridge - Windows Scheduled Task installer
# Runs the persistent HTTP companion server on http://127.0.0.1:17890
# Usage: .\install.ps1  (or .\install.ps1 -Uninstall to remove)

param(
    [switch]$Uninstall,
    [int]$Port = 17890
)

$TaskName = "MegaGrab-Bridge"
$BridgeDir = $PSScriptRoot
$HostScript = Join-Path $BridgeDir "host.mjs"
$NodeExe = (Get-Command node -ErrorAction SilentlyContinue).Source

if ($Uninstall) {
    Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host "Task '$TaskName' removed." -ForegroundColor Yellow
    exit 0
}

if (-not $NodeExe) {
    Write-Host "ERROR: node.exe not found in PATH." -ForegroundColor Red
    exit 1
}

if (-not (Test-Path $HostScript)) {
    Write-Host "ERROR: host.mjs not found at $HostScript" -ForegroundColor Red
    exit 1
}

# Remove existing task if present
Unregister-ScheduledTask -TaskName $TaskName -Confirm:$false -ErrorAction SilentlyContinue

$Action = New-ScheduledTaskAction `
    -Execute "conhost.exe" `
    -Argument "--headless `"$NodeExe`" `"$HostScript`" --http --port $Port" `
    -WorkingDirectory $BridgeDir

$Trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME

$Settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries `
    -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -RestartCount 3 `
    -RestartInterval (New-TimeSpan -Minutes 1) `
    -ExecutionTimeLimit (New-TimeSpan -Days 365)

Register-ScheduledTask `
    -TaskName $TaskName `
    -Action $Action `
    -Trigger $Trigger `
    -Settings $Settings `
    -Description "Mega Grab local HTTP companion bridge (port $Port)" `
    -Force | Out-Null

Start-ScheduledTask -TaskName $TaskName

Write-Host ""
Write-Host "Mega Grab Local Bridge installed and started!" -ForegroundColor Green
Write-Host "  Task name  : $TaskName"
Write-Host "  Node       : $NodeExe"
Write-Host "  Script     : $HostScript"
Write-Host "  URL        : http://127.0.0.1:$Port"
Write-Host "  Auto-start : At logon"
Write-Host "  Restart    : 3 retries, 1 min interval"
Write-Host ""
Write-Host "To uninstall: .\install.ps1 -Uninstall" -ForegroundColor Cyan
