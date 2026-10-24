<#
.SYNOPSIS
  Restarts the Gemini APK Builder server (for example after editing config\api.env).
.DESCRIPTION
  Run in PowerShell opened with "Run as administrator". Stopping a scheduled task
  leaves its child processes running, so this also stops the server processes
  before starting the tasks again.
#>
[CmdletBinding()]
param([string]$InstallDir = "C:\GeminiApkBuilder")
$ErrorActionPreference = "Stop"
$tasks = @("GeminiApkBuilder Server", "GeminiApkBuilder Tunnel") |
  Where-Object { Get-ScheduledTask -TaskName $_ -ErrorAction SilentlyContinue }

foreach ($task in $tasks) { Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue }
Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*run-supervised.ps1*$InstallDir*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2
foreach ($task in $tasks) { Start-ScheduledTask -TaskName $task; Write-Host "Started: $task" }
