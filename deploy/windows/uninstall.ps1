<#
.SYNOPSIS
  Stops and removes the Gemini APK Builder background tasks.
.DESCRIPTION
  Run in PowerShell opened with "Run as administrator". Files are kept unless you
  pass -DeleteFiles, which removes the whole install folder, including the
  database, APKs, and the server access key. The Cloudflare tunnel and its DNS
  record stay in your Cloudflare account; delete them in the dashboard if needed.
#>
[CmdletBinding()]
param(
  [string]$InstallDir = "C:\GeminiApkBuilder",
  [switch]$DeleteFiles
)
$ErrorActionPreference = "Stop"

foreach ($task in @("GeminiApkBuilder Server", "GeminiApkBuilder Tunnel")) {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $task -Confirm:$false
    Write-Host "Removed task: $task"
  }
}
Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*run-supervised.ps1*$InstallDir*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

if ($DeleteFiles) {
  Start-Sleep -Seconds 2
  Remove-Item -Recurse -Force -Path $InstallDir
  Write-Host "Deleted $InstallDir"
} else {
  Write-Host "Stopped. Files are still in $InstallDir (run with -DeleteFiles to remove them)."
}
