<#
.SYNOPSIS
  Keeps one program running and restarts it 10 seconds after it exits.
.DESCRIPTION
  The scheduled tasks created by install.ps1 run this script. The definition file
  is JSON: { "filePath", "arguments": [..], "workingDirectory", "logPrefix", "environment": {..} }.
#>
param([Parameter(Mandatory = $true)][string]$Definition)

$ErrorActionPreference = "Continue"
$service = Get-Content -Raw -Path $Definition | ConvertFrom-Json

if ($service.environment) {
  foreach ($entry in $service.environment.PSObject.Properties) {
    [Environment]::SetEnvironmentVariable($entry.Name, [string]$entry.Value, "Process")
  }
}

# Quote each argument for the Windows command line.
$commandLine = ($service.arguments | ForEach-Object {
    $value = [string]$_
    if ($value -match '[\s"]') { '"' + ($value -replace '"', '\"') + '"' } else { $value }
  }) -join " "

while ($true) {
  foreach ($stream in @("out", "err")) {
    $log = "$($service.logPrefix).$stream.log"
    if ((Test-Path $log) -and ((Get-Item $log).Length -gt 0)) {
      Move-Item -Force -Path $log -Destination "$($service.logPrefix).$stream.previous.log"
    }
  }
  $started = Get-Date
  try {
    $process = Start-Process -FilePath $service.filePath -ArgumentList $commandLine `
      -WorkingDirectory $service.workingDirectory -NoNewWindow -PassThru -Wait `
      -RedirectStandardOutput "$($service.logPrefix).out.log" `
      -RedirectStandardError "$($service.logPrefix).err.log"
    $result = "exit code $($process.ExitCode)"
  } catch {
    $result = "could not start: $($_.Exception.Message)"
  }
  $seconds = [int]((Get-Date) - $started).TotalSeconds
  Add-Content -Path "$($service.logPrefix).supervisor.log" `
    -Value "$(Get-Date -Format o) stopped ($result) after $seconds s; restarting in 10 s"
  Start-Sleep -Seconds 10
}
