<#
.SYNOPSIS
  Runs the APK Builder server on this PC for testing: no VPS, no domain, no admin rights.

.DESCRIPTION
  Uses the Node.js 22+ and Java 17+ already installed on this PC and runs the server
  from this project folder. By default it also starts a temporary Cloudflare
  "quick tunnel": a free, random https://<words>.trycloudflare.com address that
  Gemini and your phone can reach. No Cloudflare account or domain is needed, but
  the address changes every time you start the script.

    powershell -ExecutionPolicy Bypass -File .\deploy\windows\try-local.ps1
    powershell -ExecutionPolicy Bypass -File .\deploy\windows\try-local.ps1 -LocalOnly

  -LocalOnly skips the public address; then only the built-in smoke test (which
  acts like Gemini) can reach the server. Press Ctrl+C to stop everything.

  For a permanent address, install the server with install.ps1 instead.
#>
[CmdletBinding()]
param(
  [int]$Port = 8090,
  [switch]$LocalOnly,
  [string]$DataDir = (Join-Path $env:LOCALAPPDATA "GeminiApkBuilderLocal")
)
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

function Invoke-Native([scriptblock]$Block) {
  $previous = $ErrorActionPreference
  $ErrorActionPreference = "Continue"
  try { & $Block } finally { $ErrorActionPreference = $previous }
}
function Fail([string]$Text) { Write-Host "ERROR: $Text" -ForegroundColor Red; exit 1 }

$Root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null

# --- Requirements ----------------------------------------------------------------
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { Fail "Node.js 22 or newer is required (https://nodejs.org)." }
$nodeMajor = [int]((Invoke-Native { & node --version }) -replace '^v(\d+).*', '$1')
if ($nodeMajor -lt 22) { Fail "Node.js 22 or newer is required; this PC has $(& node --version)." }
$javaLine = (Invoke-Native { & java -version 2>&1 } | Select-Object -First 1) -as [string]
if (-not $javaLine -or $javaLine -notmatch 'version "(\d+)') { Fail "Java 17 or newer is required (for example Eclipse Temurin 17)." }
if ([int]$Matches[1] -lt 17) { Fail "Java 17 or newer is required; found: $javaLine" }

# --- Build the server -------------------------------------------------------------
Write-Host "==> Preparing the server (first run takes a few minutes)" -ForegroundColor Cyan
Push-Location $Root
try {
  $env:COREPACK_ENABLE_DOWNLOAD_PROMPT = "0"
  Invoke-Native { & corepack pnpm install --frozen-lockfile --filter "@workspace/api-server..." --filter "@workspace/scripts..." | Out-Null }
  if ($LASTEXITCODE -ne 0) { Fail "Installing dependencies failed. Run 'corepack pnpm install' in $Root to see why." }
  Invoke-Native { & corepack pnpm --filter "@workspace/api-server" run build | Out-Null }
  if ($LASTEXITCODE -ne 0) { Fail "Building the server failed. Run 'corepack pnpm --filter @workspace/api-server run build' to see why." }
} finally {
  Pop-Location
}

# --- Access key (kept between runs) -------------------------------------------------
$keyFile = Join-Path $DataDir "access-key.txt"
if (Test-Path $keyFile) {
  $ServerKey = (Get-Content -Raw $keyFile).Trim()
} else {
  $bytes = New-Object byte[] 24
  [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  $ServerKey = [Convert]::ToBase64String($bytes).Replace('+', 'A').Replace('/', 'B').TrimEnd('=')
  [System.IO.File]::WriteAllText($keyFile, $ServerKey)
}

# --- Temporary public address ---------------------------------------------------------
$tunnel = $null
$PublicUrl = "http://127.0.0.1:$Port"
if (-not $LocalOnly) {
  $cloudflared = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
  if (-not $cloudflared) {
    $cloudflared = Join-Path $DataDir "cloudflared.exe"
    if (-not (Test-Path $cloudflared)) {
      Write-Host "==> Downloading cloudflared" -ForegroundColor Cyan
      Invoke-WebRequest -UseBasicParsing -OutFile $cloudflared `
        -Uri "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe"
    }
  }
  Write-Host "==> Starting a temporary public HTTPS address" -ForegroundColor Cyan
  $tunnelLog = Join-Path $DataDir "tunnel.log"
  Remove-Item -Force $tunnelLog -ErrorAction SilentlyContinue
  $tunnel = Start-Process -FilePath $cloudflared -PassThru -WindowStyle Hidden `
    -ArgumentList "tunnel --no-autoupdate --url http://127.0.0.1:$Port" `
    -RedirectStandardError $tunnelLog -RedirectStandardOutput (Join-Path $DataDir "tunnel.out.log")
  for ($i = 0; $i -lt 60 -and $PublicUrl -like "http://*"; $i++) {
    Start-Sleep -Seconds 1
    $found = Select-String -Path $tunnelLog -Pattern 'https://[a-z0-9-]+\.trycloudflare\.com' -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($found) { $PublicUrl = $found.Matches[0].Value }
  }
  if ($PublicUrl -like "http://*") {
    Stop-Process -Id $tunnel.Id -Force -ErrorAction SilentlyContinue
    Fail "Cloudflare did not return a temporary address (see $tunnelLog). Try again, or use -LocalOnly."
  }
}

# --- Config and start -------------------------------------------------------------------
$config = Join-Path $DataDir "local.env"
$lines = @(
  "NODE_ENV=development",
  "PORT=$Port",
  "HOST=127.0.0.1",
  "DATA_DIR=$(Join-Path $DataDir 'data')",
  "SERVER_ACCESS_KEY=$ServerKey"
)
if (-not $LocalOnly) { $lines += "PUBLIC_BASE_URL=$PublicUrl" }
[System.IO.File]::WriteAllText($config, (($lines -join "`r`n") + "`r`n"))

Write-Host ""
Write-Host "APK Builder test server" -ForegroundColor Green
Write-Host "  Server address (phone app):  $PublicUrl"
Write-Host "  Access key:                  $ServerKey"
Write-Host "  MCP URL (Gemini):            $PublicUrl/mcp"
if ($LocalOnly) {
  Write-Host ""
  Write-Host "  Local only: the phone app and Gemini need the public address (run without -LocalOnly)."
  Write-Host "  Test like Gemini from a second PowerShell window:"
  Write-Host "    corepack pnpm --filter @workspace/scripts run smoke -- --server $PublicUrl --key $ServerKey"
} else {
  Write-Host ""
  Write-Host "  1. Phone app > Connect: enter the server address and access key, tap Save and check server, then Connect this phone."
  Write-Host "  2. gemini.google.com > Settings > Connected apps > Add a custom app: paste the MCP URL and enter the pairing code from the phone."
  Write-Host "  This address changes each time you start this script; update it in the phone app (disconnect first) and in Gemini."
}
Write-Host ""
Write-Host "  The first build downloads the Android SDK and takes 5-10 minutes. Press Ctrl+C to stop." -ForegroundColor Yellow
Write-Host ""

Push-Location (Join-Path $Root "artifacts\api-server")
try {
  & node --enable-source-maps dist\index.mjs --config $config
} finally {
  Pop-Location
  if ($tunnel) { Stop-Process -Id $tunnel.Id -Force -ErrorAction SilentlyContinue }
}
