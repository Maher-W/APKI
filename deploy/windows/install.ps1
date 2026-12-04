<#
.SYNOPSIS
  Installs or updates the Gemini APK Builder server on Windows and publishes it
  on your domain through a Cloudflare Tunnel.

.DESCRIPTION
  Run from an extracted copy of the project, in PowerShell opened with
  "Run as administrator":

    powershell -ExecutionPolicy Bypass -File .\deploy\windows\install.ps1 -Domain gemini.example.com

  Everything goes into one folder (default C:\GeminiApkBuilder): its own Node.js
  and Java, the app, data, logs, and config. Nothing else on the machine (IIS,
  other websites, other Node or Java installs) is changed. Run the same command
  again to update; the access key, database, and APKs are kept.

.PARAMETER Domain
  Required. Your own public host name for the server, such as gemini.yourdomain.com,
  on a domain whose DNS is managed by Cloudflare.
.PARAMETER TunnelToken
  Optional token of a tunnel created in the Cloudflare dashboard. Without it, the
  script signs in to Cloudflare in your browser and creates the tunnel and DNS record.
.PARAMETER SkipTunnel
  Do not set up Cloudflare (for example when another reverse proxy publishes port 8080).
.PARAMETER RunAs
  Account for the background tasks: LocalService (default, least privilege) or System.
#>
[CmdletBinding()]
param(
  [string]$Domain = "",
  [string]$InstallDir = "C:\GeminiApkBuilder",
  [int]$Port = 8080,
  [string]$TunnelToken = "",
  [switch]$SkipTunnel,
  [switch]$SkipSmokeTest,
  [ValidateSet("LocalService", "System")][string]$RunAs = "LocalService",
  # For testing only: no scheduled tasks or permission changes, so no administrator rights needed.
  [switch]$NoAutoStart
)

$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$NodeMajor = 24
$JavaMajor = 17
$ServerTask = "GeminiApkBuilder Server"
$TunnelTask = "GeminiApkBuilder Tunnel"
$TunnelName = "gemini-apk-builder"

function Step([string]$Text) { Write-Host ""; Write-Host "==> $Text" -ForegroundColor Cyan }
function Info([string]$Text) { Write-Host "    $Text" }
function Fail([string]$Text) {
  Write-Host ""
  Write-Host "ERROR: $Text" -ForegroundColor Red
  exit 1
}
function Write-Utf8File([string]$Path, [string]$Content) {
  # No byte-order mark: Node and cloudflared read these files.
  [System.IO.File]::WriteAllText($Path, $Content, (New-Object System.Text.UTF8Encoding $false))
}
function Expand-Zip([string]$Zip, [string]$Destination) {
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  $tar = Join-Path $env:SystemRoot "System32\tar.exe"
  if (Test-Path $tar) {
    Invoke-Native { & $tar -xf $Zip -C $Destination }
    if ($LASTEXITCODE -eq 0) { return }
  }
  Expand-Archive -Path $Zip -DestinationPath $Destination -Force
}
function Get-Sha256([string]$Path) { (Get-FileHash -Algorithm SHA256 -Path $Path).Hash.ToLowerInvariant() }
function Download([string]$Url, [string]$Destination) {
  Info "Downloading $Url"
  Invoke-WebRequest -UseBasicParsing -Uri $Url -OutFile $Destination
}
# Windows PowerShell 5.1 turns a program's stderr output into a terminating error when
# $ErrorActionPreference is Stop, so native commands run with Continue.
function Invoke-Native([scriptblock]$Block) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { & $Block } finally { $ErrorActionPreference = $previous }
}
function Invoke-Checked([string]$FilePath, [string[]]$Arguments, [string]$What) {
  Invoke-Native { & $FilePath @Arguments }
  if ($LASTEXITCODE -ne 0) { Fail "$What failed (exit code $LASTEXITCODE)." }
}

# --- Checks -------------------------------------------------------------------
$identity = [Security.Principal.WindowsIdentity]::GetCurrent()
$isAdmin = (New-Object Security.Principal.WindowsPrincipal($identity)).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $isAdmin -and -not $NoAutoStart) {
  Fail "Open PowerShell with 'Run as administrator' and run this script again."
}
if (-not [Environment]::Is64BitOperatingSystem) { Fail "64-bit Windows is required." }
if (-not $Domain) {
  Fail "Give your own domain, for example: -Domain gemini.yourdomain.com"
}
if ($Domain -notmatch '^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$') {
  Fail "Domain must be a host name such as gemini.example.com (no https://, no path)."
}

$Source = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
if (-not (Test-Path (Join-Path $Source "artifacts\api-server\package.json"))) {
  Fail "Run this script from inside the extracted project folder (deploy\windows\install.ps1)."
}
$App = Join-Path $InstallDir "app"
$Runtime = Join-Path $InstallDir "runtime"
$Data = Join-Path $InstallDir "data"
$ConfigDir = Join-Path $InstallDir "config"
$Logs = Join-Path $InstallDir "logs"
$Bin = Join-Path $InstallDir "bin"
foreach ($dir in @($InstallDir, $Runtime, $Data, $ConfigDir, $Logs, $Bin)) {
  New-Item -ItemType Directory -Force -Path $dir | Out-Null
}

$LocalServiceSid = "S-1-5-19"
$RunAsSid = if ($RunAs -eq "System") { "S-1-5-18" } else { $LocalServiceSid }
$RunAsAccount = (New-Object System.Security.Principal.SecurityIdentifier($RunAsSid)).Translate([System.Security.Principal.NTAccount]).Value
if (-not $NoAutoStart) {
  # New files below inherit this, so the service account can read the app and runtimes.
  Invoke-Checked "icacls.exe" @($InstallDir, "/grant", "*$($RunAsSid):(OI)(CI)RX", "/C", "/Q") "Granting read access to $InstallDir"
}

$free = (Get-PSDrive -Name ($InstallDir.Substring(0, 1))).Free
if ($free -lt 10GB) { Info "Warning: less than 10 GB free on this drive. The Android SDK and Gradle caches need about 6 GB." }

# --- Stop a previous installation --------------------------------------------
Step "Stopping any running APK Builder processes"
foreach ($task in @($ServerTask, $TunnelTask)) {
  if (Get-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $task -ErrorAction SilentlyContinue
  }
}
# Stopping a task leaves its child processes running, so stop everything started from the install folder.
Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith($InstallDir, [StringComparison]::OrdinalIgnoreCase) } |
  ForEach-Object { Info "Stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue }
Get-CimInstance Win32_Process -Filter "Name = 'powershell.exe'" |
  Where-Object { $_.CommandLine -and $_.CommandLine -like "*run-supervised.ps1*$InstallDir*" } |
  ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
Start-Sleep -Seconds 2

# --- Runtimes -----------------------------------------------------------------
Step "Preparing Node.js $NodeMajor and Java $JavaMajor (private copies in $Runtime)"
$NodeDir = Join-Path $Runtime "node"
$NodeExe = Join-Path $NodeDir "node.exe"
if (-not (Test-Path $NodeExe)) {
  $index = Invoke-RestMethod -UseBasicParsing -Uri "https://nodejs.org/dist/index.json"
  $release = $index | Where-Object { $_.version -like "v$NodeMajor.*" -and $_.files -contains "win-x64-zip" } | Select-Object -First 1
  if (-not $release) { Fail "Could not find a Node.js $NodeMajor release." }
  $name = "node-$($release.version)-win-x64"
  $zip = Join-Path $env:TEMP "$name.zip"
  Download "https://nodejs.org/dist/$($release.version)/$name.zip" $zip
  $sums = (Invoke-WebRequest -UseBasicParsing -Uri "https://nodejs.org/dist/$($release.version)/SHASUMS256.txt").Content
  $expected = ($sums -split "`n" | Where-Object { $_ -match " $name\.zip$" }) -replace "\s.*$", ""
  if ((Get-Sha256 $zip) -ne $expected.Trim()) { Fail "The Node.js download is corrupted (checksum mismatch)." }
  $unpack = Join-Path $Runtime "node-unpack"
  Remove-Item -Recurse -Force $unpack -ErrorAction SilentlyContinue
  Expand-Zip $zip $unpack
  Move-Item -Path (Join-Path $unpack $name) -Destination $NodeDir
  Remove-Item -Recurse -Force $unpack, $zip
}
Info "Node.js $(& $NodeExe --version)"

$JavaDir = Join-Path $Runtime "jdk$JavaMajor"
$JavaExe = Join-Path $JavaDir "bin\java.exe"
if (-not (Test-Path $JavaExe)) {
  $assets = Invoke-RestMethod -UseBasicParsing -Uri "https://api.adoptium.net/v3/assets/latest/$JavaMajor/hotspot?architecture=x64&image_type=jdk&os=windows&vendor=eclipse"
  $package = $assets[0].binary.package
  $zip = Join-Path $env:TEMP $package.name
  Download $package.link $zip
  if ((Get-Sha256 $zip) -ne $package.checksum.ToLowerInvariant()) { Fail "The Java download is corrupted (checksum mismatch)." }
  $unpack = Join-Path $Runtime "jdk-unpack"
  Remove-Item -Recurse -Force $unpack -ErrorAction SilentlyContinue
  Expand-Zip $zip $unpack
  Move-Item -Path (Get-ChildItem $unpack | Select-Object -First 1).FullName -Destination $JavaDir
  Remove-Item -Recurse -Force $unpack, $zip
}
Info ((Invoke-Native { & $JavaExe -version 2>&1 }) | Select-Object -First 1 | ForEach-Object { "$_" })

$env:Path = "$NodeDir;$(Join-Path $JavaDir 'bin');$env:Path"
$env:JAVA_HOME = $JavaDir
$env:COREPACK_HOME = Join-Path $Runtime "corepack"
$env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"
$env:CI = "true"
$Corepack = Join-Path $NodeDir "node_modules\corepack\dist\corepack.js"
function Pnpm([string[]]$Arguments, [string]$What) {
  Push-Location $App
  try { Invoke-Checked $NodeExe (@($Corepack, "pnpm") + $Arguments) $What } finally { Pop-Location }
}

# --- Application ----------------------------------------------------------------
Step "Copying the application to $App"
if ($Source.TrimEnd('\') -ine $App.TrimEnd('\')) {
  Invoke-Native { & robocopy $Source $App /MIR /XD node_modules .git generated-artifacts dist android .expo .local .cache /XF "*.tsbuildinfo" /NFL /NDL /NJH /NJS /NP | Out-Null }
  if ($LASTEXITCODE -ge 8) { Fail "Copying files failed (robocopy exit code $LASTEXITCODE)." }
}

Step "Installing server dependencies (a few minutes the first time)"
# pnpm hard-links files from its store, and hard links share permissions, so the store
# must live inside the install folder for the service account to read node_modules.
Pnpm @("install", "--frozen-lockfile", "--store-dir", (Join-Path $Runtime "pnpm-store"), "--filter", "@workspace/api-server...", "--filter", "@workspace/scripts...") "Dependency install"
Pnpm @("--filter", "@workspace/api-server", "run", "build") "Server build"

# --- Configuration --------------------------------------------------------------
Step "Writing configuration"
$ConfigFile = Join-Path $ConfigDir "api.env"
$existing = @{}
if (Test-Path $ConfigFile) {
  foreach ($line in Get-Content $ConfigFile) {
    if ($line -match '^\s*([A-Z_]+)=(.*)$') { $existing[$Matches[1]] = $Matches[2] }
  }
}
$ServerKey = $existing["SERVER_ACCESS_KEY"]
if (-not $ServerKey) {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $ServerKey = [Convert]::ToBase64String($bytes).Replace('+', 'A').Replace('/', 'B').TrimEnd('=')
  Info "Generated a new server access key."
} else {
  Info "Kept the existing server access key."
}
$settings = [ordered]@{
  NODE_ENV          = "production"
  PORT              = "$Port"
  HOST              = "127.0.0.1"
  PUBLIC_BASE_URL   = "https://$Domain"
  DATA_DIR          = $Data
  ANDROID_SDK_ROOT  = (Join-Path $Data "android-sdk")
  JAVA_HOME         = $JavaDir
  SERVER_ACCESS_KEY = $ServerKey
}
# Keep any extra settings added by hand (for example BUILDS_PER_DAY).
foreach ($key in $existing.Keys) { if (-not $settings.Contains($key)) { $settings[$key] = $existing[$key] } }
Write-Utf8File $ConfigFile ((($settings.GetEnumerator() | ForEach-Object { "$($_.Key)=$($_.Value)" }) -join "`r`n") + "`r`n")

# --- Permissions ----------------------------------------------------------------
if (-not $NoAutoStart) {
  Step "Setting folder permissions for $RunAsAccount"
  foreach ($dir in @($Data, $Logs)) {
    Invoke-Checked "icacls.exe" @($dir, "/grant", "*$($RunAsSid):(OI)(CI)M", "/T", "/C", "/Q") "Granting access to $dir"
  }
  # Only administrators, SYSTEM, and the service account may read the access key and tunnel credentials.
  Invoke-Checked "icacls.exe" @($ConfigDir, "/inheritance:r", "/grant:r", "*S-1-5-32-544:(OI)(CI)F", "*S-1-5-18:(OI)(CI)F", "*$($RunAsSid):(OI)(CI)RX", "/T", "/C", "/Q") "Protecting $ConfigDir"
  # Builds can fail on Windows paths longer than 260 characters.
  New-ItemProperty -Path "HKLM:\SYSTEM\CurrentControlSet\Control\FileSystem" -Name LongPathsEnabled -Value 1 -PropertyType DWord -Force | Out-Null
}

# --- Background tasks -----------------------------------------------------------
$Supervisor = Join-Path $App "deploy\windows\run-supervised.ps1"
function Register-SupervisedTask([string]$TaskName, [string]$DefinitionPath) {
  $action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -NonInteractive -ExecutionPolicy Bypass -File `"$Supervisor`" -Definition `"$DefinitionPath`""
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $taskSettings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances IgnoreNew -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)
  $principal = New-ScheduledTaskPrincipal -UserId $RunAsAccount -LogonType ServiceAccount -RunLevel Limited
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Settings $taskSettings -Principal $principal -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName
}

$ServerDefinition = Join-Path $ConfigDir "server.service.json"
Write-Utf8File $ServerDefinition (@{
    filePath         = $NodeExe
    arguments        = @("--enable-source-maps", (Join-Path $App "artifacts\api-server\dist\index.mjs"), "--config", $ConfigFile)
    workingDirectory = (Join-Path $App "artifacts\api-server")
    logPrefix        = (Join-Path $Logs "server")
    environment      = @{ JAVA_HOME = $JavaDir; PATH = "$NodeDir;$(Join-Path $JavaDir 'bin');$env:SystemRoot\System32;$env:SystemRoot;$env:SystemRoot\System32\WindowsPowerShell\v1.0" }
  } | ConvertTo-Json -Depth 4)

Step "Starting the server"
if ($NoAutoStart) {
  Info "NoAutoStart: start it yourself with: powershell -File `"$Supervisor`" -Definition `"$ServerDefinition`""
} else {
  Register-SupervisedTask $ServerTask $ServerDefinition
}

$healthy = $false
for ($i = 0; $i -lt 60 -and -not $NoAutoStart; $i++) {
  try {
    if ((Invoke-RestMethod -UseBasicParsing -TimeoutSec 3 -Uri "http://127.0.0.1:$Port/api/healthz").status -eq "ok") { $healthy = $true; break }
  } catch { }
  Start-Sleep -Seconds 2
}
if (-not $NoAutoStart) {
  if (-not $healthy) {
    Write-Host ""
    Get-Content -Tail 30 -Path (Join-Path $Logs "server.err.log"), (Join-Path $Logs "server.out.log") -ErrorAction SilentlyContinue
    Fail "The server did not start. The log lines above show why (full logs in $Logs). If it is a permission problem, run again with -RunAs System."
  }
  Info "Server is running on http://127.0.0.1:$Port"
}

# --- Cloudflare Tunnel ------------------------------------------------------------
$PublicReady = $false
if (-not $SkipTunnel) {
  Step "Publishing https://$Domain with a Cloudflare Tunnel"
  $Cloudflared = Join-Path $Bin "cloudflared.exe"
  if (-not (Test-Path $Cloudflared)) {
    Download "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe" $Cloudflared
  }
  Info (Invoke-Native { & $Cloudflared --version 2>&1 } | ForEach-Object { "$_" } | Select-Object -First 1)
  $TunnelDir = Join-Path $ConfigDir "cloudflared"
  New-Item -ItemType Directory -Force -Path $TunnelDir | Out-Null
  $TunnelDefinition = Join-Path $ConfigDir "tunnel.service.json"

  if ($TunnelToken) {
    $tokenFile = Join-Path $TunnelDir "token.txt"
    Write-Utf8File $tokenFile $TunnelToken.Trim()
    $tunnelArguments = @("tunnel", "--no-autoupdate", "run", "--token-file", $tokenFile)
    Info "Using the tunnel token. In the Cloudflare dashboard, give the tunnel a public hostname"
    Info "$Domain -> HTTP -> localhost:$Port."
  } else {
    $cert = Join-Path $TunnelDir "cert.pem"
    if (-not (Test-Path $cert)) {
      $defaultCert = Join-Path $env:USERPROFILE ".cloudflared\cert.pem"
      if (-not (Test-Path $defaultCert)) {
        Info "A browser window opens: sign in to Cloudflare and choose the domain for $Domain."
        Invoke-Checked $Cloudflared @("tunnel", "login") "Cloudflare sign-in"
      }
      Copy-Item $defaultCert $cert
    }
    $env:TUNNEL_ORIGIN_CERT = $cert
    $credentials = Join-Path $TunnelDir "credentials.json"
    function Find-Tunnel {
      $raw = (Invoke-Native { & $Cloudflared tunnel list --output json --name $TunnelName 2>$null } | Out-String).Trim()
      if (-not $raw -or $raw -eq "null") { return $null }
      return ($raw | ConvertFrom-Json) | Where-Object { $_.name -eq $TunnelName -and -not $_.deleted_at } | Select-Object -First 1
    }
    $tunnel = Find-Tunnel
    if (-not $tunnel) {
      Invoke-Checked $Cloudflared @("tunnel", "create", "--credentials-file", $credentials, $TunnelName) "Creating the tunnel"
      $tunnel = Find-Tunnel
      if (-not $tunnel) { Fail "The tunnel was created but could not be found. Run the script again." }
    } elseif (-not (Test-Path $credentials)) {
      Invoke-Checked $Cloudflared @("tunnel", "token", "--cred-file", $credentials, $tunnel.id) "Fetching tunnel credentials"
    }
    Invoke-Checked $Cloudflared @("tunnel", "route", "dns", "--overwrite-dns", $tunnel.id, $Domain) "Creating the DNS record for $Domain"
    $tunnelConfig = Join-Path $TunnelDir "config.yml"
    Write-Utf8File $tunnelConfig @"
tunnel: $($tunnel.id)
credentials-file: $credentials
ingress:
  - hostname: $Domain
    service: http://127.0.0.1:$Port
  - service: http_status:404
"@
    $tunnelArguments = @("tunnel", "--no-autoupdate", "--config", $tunnelConfig, "run")
  }

  if (-not $NoAutoStart) {
    Invoke-Checked "icacls.exe" @($TunnelDir, "/grant", "*$($RunAsSid):(OI)(CI)RX", "/T", "/C", "/Q") "Granting tunnel access"
  }
  Write-Utf8File $TunnelDefinition (@{
      filePath         = $Cloudflared
      arguments        = $tunnelArguments
      workingDirectory = $TunnelDir
      logPrefix        = (Join-Path $Logs "tunnel")
    } | ConvertTo-Json -Depth 4)
  if (-not $NoAutoStart) {
    Register-SupervisedTask $TunnelTask $TunnelDefinition
    Info "Waiting for https://$Domain to answer..."
    for ($i = 0; $i -lt 45; $i++) {
      try {
        if ((Invoke-RestMethod -UseBasicParsing -TimeoutSec 5 -Uri "https://$Domain/api/healthz").status -eq "ok") { $PublicReady = $true; break }
      } catch { }
      Start-Sleep -Seconds 4
    }
    if ($PublicReady) { Info "https://$Domain is online." }
    else { Info "https://$Domain is not answering yet. DNS can take a few minutes; see $Logs\tunnel.err.log." }
  }
}

# --- Smoke test -------------------------------------------------------------------
if (-not $SkipSmokeTest -and -not $NoAutoStart) {
  $target = if ($PublicReady) { "https://$Domain" } else { "http://127.0.0.1:$Port" }
  Step "Testing everything against $target (the first build downloads the Android SDK: 5-10 minutes)"
  Push-Location $App
  Invoke-Native { & $NodeExe $Corepack pnpm --filter "@workspace/scripts" run smoke -- --server $target --key $ServerKey }
  $smokeExit = $LASTEXITCODE
  Pop-Location
  if ($smokeExit -ne 0) { Info "Some checks failed; see the output above and the logs in $Logs." }
}

# --- Summary ------------------------------------------------------------------------
$summary = @"
Gemini APK Builder server
=========================
Server address (phone app):  https://$Domain
Server access key:            $ServerKey
MCP URL (Gemini custom app):  https://$Domain/mcp

Next steps
1. Install the Gemini APK Builder app on your Android phone.
2. In the app, open Gemini MCP, enter the server address and access key, tap
   "Save and check server", then "Connect this phone".
3. On gemini.google.com: Settings > Connected apps > Add a custom app, paste the
   MCP URL, and enter the pairing code from the phone app when asked.

Files: config $ConfigDir, data $Data, logs $Logs
Update: run install.ps1 again from a newer copy of the project.
"@
$infoFile = Join-Path $ConfigDir "CONNECTION-INFO.txt"
Write-Utf8File $infoFile $summary
Write-Host ""
Write-Host $summary -ForegroundColor Green
Write-Host "(Saved to $infoFile)"
